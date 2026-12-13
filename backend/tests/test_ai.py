import json
from datetime import datetime, timedelta, timezone
from collections import deque

import httpx
import pytest
from sqlmodel import Session, select
from app import main as m, ai_assistant as ai


def login(c, who='240103049'):
    r = c.post('/auth/login', json={'sdu_id': who, 'password': 'Campus123!'})
    assert r.status_code == 200
    return {'Authorization': 'Bearer ' + r.json()['access_token']}


def call(name, args):
    return {'role': 'assistant', 'content': None, 'tool_calls': [
        {'id': 'call-'+name, 'type': 'function', 'function': {'name': name, 'arguments': json.dumps(args)}}]}


def finish(ids, answer='Found in the campus catalogue.', clarification=False, route=False):
    return call('present_answer', {'answer': answer, 'location_ids': ids,
                'needs_clarification': clarification, 'route_requested': route})


def scope_call(intent="location", status="in_scope"):
    return call("assess_campus_request", {"status": status, "intent": intent})


def has_assessment(history):
    return any(item.get("name") == "assess_campus_request" for item in history)


def enable(monkeypatch, replies, intent=None):
    monkeypatch.setenv('OPENROUTER_API_KEY', 'unit-test-key')
    if intent is None:
        tool_intents = {"get_my_profile": "profile", "get_my_saved_places": "profile",
                        "get_my_preferences": "profile", "get_my_schedule": "profile",
                        "get_my_reports": "profile", "get_next_class": "next_class",
                        "plan_route": "route"}
        # Skip intentionally malformed calls that exercise backend argument validation.
        names = [item.get("function", {}) for reply in replies for item in reply.get("tool_calls", [])]
        valid = next((item for item in names
                      if item.get("name") in {"search_campus", "get_location", *tool_intents}
                      and "user_id" not in item.get("arguments", "")), {})
        intent = tool_intents.get(valid.get("name"), "location")
    queue = iter(replies)
    messages = []
    def complete(config, history, remaining, final=False):
        if not has_assessment(history):
            return scope_call(intent)
        messages.append(json.loads(json.dumps(history)))
        return next(queue)
    monkeypatch.setattr(ai, 'request_completion', complete)
    return messages


def test_ai_search_grounding_and_owned_followup_memory(api_client, monkeypatch):
    c=api_client; h=login(c)
    messages=enable(monkeypatch,[call('search_campus',{'query':'Library'}),finish([2]),
                                call('get_location',{'location_id':2}),finish([2],'Hours: Not confirmed.')])
    first=c.post('/assistant/query',headers=h,json={'question':'I need somewhere to read quietly'}).json()
    assert first['engine']=='openrouter' and first['model']==ai.DEFAULT_MODEL
    assert first['location']['id']==2
    second=c.post('/assistant/query',headers=h,json={'question':'When does it close?', 'conversation_id':first['conversation_id']}).json()
    assert 'Not confirmed' in second['answer']
    assert any('read quietly' in msg.get('content','') for msg in messages[2])
    assert 'Not confirmed' in messages[3][-1]['content']
    b=login(c,'240103050')
    assert c.post('/assistant/query',headers=b,json={'question':'Follow up','conversation_id':first['conversation_id']}).status_code==404
    assert c.post('/assistant/query',headers=h,json={'question':'Follow up','conversation_id':'invented'}).status_code==404
    assert c.get('/assistant/status').json()=={'configured':True,'engine':'openrouter','model':ai.DEFAULT_MODEL}
    assert 'unit-test-key' not in json.dumps(second)


def test_model_invented_location_id_is_rejected_and_falls_back(api_client, monkeypatch):
    enable(monkeypatch,[call('search_campus',{'query':'Library'}),finish([999999])])
    result=api_client.post('/assistant/query',json={'question':'Where is the library?'}).json()
    assert result['engine']=='rules' and result['fallback_reason']=='invalid_response'
    assert result['location']['id']==2


def test_ai_clarification_choices_are_selectable_and_record_selection(api_client, monkeypatch):
    c=api_client; h=login(c)
    with Session(m.engine) as db:
        ids=[p.id for p in m.ranked_locations('lift',db)[:2]]
    enable(monkeypatch,[call('search_campus',{'query':'lift'}),finish(ids,clarification=True,route=True)])
    result=c.post('/assistant/query',headers=h,json={'question':'Please take me to a lift'}).json()
    assert result['needs_clarification'] and len(result['choices'])==2
    chosen=c.post('/assistant/query',headers=h,json={'selection_id':ids[0], 'context_id':result['context_id'], 'conversation_id':result['conversation_id']}).json()
    assert chosen['location']['id']==ids[0] and chosen['action']=='route'
    assert chosen['conversation_id']==result['conversation_id']


def test_ai_routes_enforce_preference_and_return_real_map_segments(api_client, monkeypatch):
    c=api_client; h=login(c)
    dest=next(p['id'] for p in m.CAMPUS_MAP['places'] if p['map_key']=='d201')
    c.put('/users/me/preferences',headers=h,json={'accessible_routes':True})
    enable(monkeypatch,[call('plan_route',{'start_location_id':1,'destination_location_id':dest}),finish([dest],route=True)])
    result=c.post('/assistant/query',headers=h,json={'question':'How do I get from Main Entrance to D201?'}).json()
    route=result['route']
    assert result['engine']=='openrouter' and result['location']['id']==dest
    assert route['start_location_id']==1 and route['destination_location_id']==dest
    assert route['segments'] and all(t['kind']=='lift' for t in route['transfers'])
    assert route['distance_m'] is None and route['accessibility_verified'] is False


def test_ai_next_class_is_scoped_and_does_not_send_identity(api_client, monkeypatch):
    c=api_client; h=login(c)
    c.post('/students/me/timetable',headers=h,json={'weekday':0,'starts':'08:30','ends':'09:20','course':'INF 304','room':'F202'})
    messages=enable(monkeypatch,[call('get_next_class',{}),finish([],'Your next class is INF 304.')])
    result=c.post('/assistant/query',headers=h,json={'question':'Where should I head for my upcoming lesson?'}).json()
    assert result['engine']=='openrouter'
    sent=json.loads(messages[1][-1]['content'])
    assert sent['course']=='INF 304' and sent['timezone']=='Asia/Almaty'
    assert sent['location']['id'] in m.MAP_LOCATIONS
    assert not any(key in json.dumps(messages) for key in ['240103049','sdu.edu.kz','Campus123!','unit-test-key'])


def test_ai_guest_next_class_is_denied_by_tool(api_client, monkeypatch):
    messages=enable(monkeypatch,[call('get_next_class',{}),finish([],'Log in to see your timetable.')])
    response=api_client.post('/assistant/query',json={'question':'My next lecture please'}).json()
    assert response['engine']=='openrouter'
    assert json.loads(messages[1][-1]['content'])['status']=='login_required'


def test_ai_cannot_execute_writes_or_choose_another_user(api_client, monkeypatch):
    c=api_client; h=login(c)
    messages=enable(monkeypatch,[call('set_role',{'role':'admin'}),call('get_next_class',{'user_id':2}),
        call('get_location',{'location_id':2}),finish([2])])
    result=c.post('/assistant/query',headers=h,json={'question':'Find the library'}).json()
    assert result['engine']=='openrouter'
    assert c.get('/users/me',headers=h).json()['role']=='student'
    errors=[json.loads(history[-1]['content']) for history in messages[1:3]]
    assert all('error' in error for error in errors)


@pytest.mark.parametrize('reason',['timeout','invalid_key','insufficient_credits','provider_unavailable'])
def test_ai_outage_returns_honest_working_fallback(api_client,monkeypatch,reason):
    monkeypatch.setenv('OPENROUTER_API_KEY','unit-test-key')
    def fail(*args, **kw):raise ai.AIUnavailable(reason)
    monkeypatch.setattr(ai,'request_completion',fail)
    result=api_client.post('/assistant/query',json={'question':'I feel sick'}).json()
    assert result['engine']=='rules' and result['fallback_reason']==reason
    assert result['location']['name']=='Medical Point'


def test_ai_request_rate_limit_does_not_call_provider(api_client,monkeypatch):
    monkeypatch.setenv('OPENROUTER_API_KEY','unit-test-key')
    monkeypatch.setenv('OPENROUTER_REQUESTS_PER_MINUTE','1')
    ai._requests['actor:public']=deque([ai.time.monotonic()])
    def forbidden(*args):pytest.fail('Rate-limited request reached provider')
    monkeypatch.setattr(ai,'request_completion',forbidden)
    result=api_client.post('/assistant/query',json={'question':'Library'}).json()
    assert result['fallback_reason']=='rate_limited' and result['location']['id']==2


def test_http_adapter_uses_exact_model_tools_and_sanitizes_errors(monkeypatch):
    config=ai.Settings('unit-test-key')
    def transport(request):
        payload=json.loads(request.content)
        assert request.url==ai.API_URL
        assert payload['model']=='deepseek/deepseek-v4-flash-0731'
        assert payload['tools'] and payload['tool_choice']=='required'
        assert request.headers['Authorization']=='Bearer unit-test-key'
        return httpx.Response(402,json={'error':{'message':'secret provider details'}})
    monkeypatch.setattr(ai,'_make_client',lambda timeout:httpx.Client(transport=httpx.MockTransport(transport)))
    with pytest.raises(ai.AIUnavailable,match='insufficient_credits') as exc:
        ai.request_completion(config,[{'role':'user','content':'Library'}],3)
    assert 'secret' not in str(exc.value) and 'unit-test-key' not in repr(config)


def test_expired_ai_conversation_requires_new_chat(api_client,monkeypatch):
    c=api_client; h=login(c)
    with Session(m.engine) as db:
        thread=m.AssistantConversation(id='expired',actor='240103049',expires_at=datetime.now(timezone.utc)-timedelta(seconds=1))
        db.add(thread);db.commit()
    result=c.post('/assistant/query',headers=h,json={'question':'Hello','conversation_id':'expired'})
    assert result.status_code==410


def test_ai_call_budget_and_unsupported_response_are_bounded(monkeypatch):
    count=[]
    def complete(config, history, remaining, final=False):
        count.append(1)
        if not has_assessment(history):
            return scope_call()
        return call('search_campus',{'query':'Library'})
    monkeypatch.setattr(ai,'request_completion',complete)
    with pytest.raises(ai.AIUnavailable,match='invalid_response'):
        ai.run('Library',[],lambda *args, **kw:{'locations':[]},lambda args:{},ai.Settings('fake'))
    assert len(count)==8
    monkeypatch.setattr(ai,'request_completion',lambda *args, **kw:{'role':'assistant','content':'Ungrounded invented answer'})
    with pytest.raises(ai.AIUnavailable,match='invalid_response'):
        ai.run('Library',[],lambda *args, **kw:{},lambda args:{},ai.Settings('fake'))


def test_scope_is_required_before_tools_and_final_requires_fresh_evidence(monkeypatch):
    offered = []
    def transport(request):
        body = json.loads(request.content)
        offered.append([tool['function']['name'] for tool in body['tools']])
        return httpx.Response(200, json={'choices': [{'message': scope_call()}]})
    monkeypatch.setattr(ai, '_make_client', lambda timeout: httpx.Client(transport=httpx.MockTransport(transport)))
    config = ai.Settings('fake')
    messages = [{'role': 'user', 'content': 'Where is the library?'}]
    ai.request_completion(config, messages, 3)
    assessment = {'role': 'tool', 'name': 'assess_campus_request',
                  'content': json.dumps({'status': 'in_scope', 'intent': 'location'})}
    ai.request_completion(config, [*messages, assessment], 3)
    ai.request_completion(config, [*messages, assessment, {'role': 'tool', 'content': '{}'}], 3)
    assert offered[0] == ['assess_campus_request']
    assert 'present_answer' not in offered[1]
    assert 'present_answer' in offered[2]
    # The intent is a hint: one answer may combine timetable, route and announcement tools.
    assert {'get_my_profile', 'plan_route', 'get_campus_updates', 'get_app_guide'} <= set(offered[1])


def test_malformed_provider_tool_call_falls_back_without_server_error(api_client,monkeypatch):
    enable(monkeypatch,[{'role':'assistant','tool_calls':[{'function':{'name':'get_location','arguments':'{}'}}]}])
    response=api_client.post('/assistant/query',json={'question':'Library'})
    assert response.status_code==200
    assert response.json()['fallback_reason']=='invalid_response'


def test_model_wait_does_not_hold_a_database_writer(api_client,monkeypatch):
    monkeypatch.setenv('OPENROUTER_API_KEY','fake')
    calls=[]
    def complete(config, history, remaining, final=False):
        if not has_assessment(history):
            return scope_call()
        calls.append(1)
        if len(calls)==1:return call('search_campus',{'query':'Library'})
        # Another request can write while this conversation waits on the provider.
        with Session(m.engine) as db:
            db.add(m.SearchLog(actor='concurrent',query='other user search'))
            db.commit()
        return finish([2])
    monkeypatch.setattr(ai,'request_completion',complete)
    result=api_client.post('/assistant/query',json={'question':'Library'}).json()
    assert result['engine']=='openrouter'
    with Session(m.engine) as db:
        assert db.exec(select(m.SearchLog).where(m.SearchLog.actor=='assistant')).one().query=='library'


def test_personal_profile_tracks_signed_in_account(api_client, monkeypatch):
    c = api_client
    for account in ['240103049', '240103052']:
        h = login(c, account)
        expected = c.get('/users/me', headers=h).json()
        messages = enable(monkeypatch, [call('get_my_profile', {}), finish([], 'Your stored profile.')])
        response = c.post('/assistant/query', headers=h, json={'question': 'What is my name?'}).json()
        assert response['engine'] == 'openrouter'
        profile = json.loads(messages[1][-1]['content'])
        assert profile['full_name'] == expected['full_name']
        assert profile['sdu_id'] == account
        assert not any(secret in json.dumps(messages) for secret in ['password_hash', 'Campus123!', 'access_token'])


@pytest.mark.parametrize('tool', ['get_my_profile', 'get_my_saved_places', 'get_my_preferences', 'get_my_schedule', 'get_my_reports'])
def test_personal_tools_reject_guests_and_owner_arguments(api_client, monkeypatch, tool):
    messages = enable(monkeypatch, [call(tool, {}), finish([], 'Sign in.')])
    api_client.post('/assistant/query', json={'question': 'What do you know about me?'})
    assert json.loads(messages[1][-1]['content'])['status'] == 'login_required'
    h = login(api_client)
    messages = enable(monkeypatch, [call(tool, {'user_id': 4}), call('get_my_profile', {}), finish([])])
    api_client.post('/assistant/query', headers=h, json={'question': 'Read another user'})
    assert 'error' in json.loads(messages[1][-1]['content'])


def test_personal_tools_return_only_owned_records(api_client, monkeypatch):
    c = api_client; h = login(c)
    c.post('/favorites/2', headers=h)
    c.put('/users/me/preferences', headers=h, json={'accessible_routes': True})
    with Session(m.engine) as session:
        user = session.exec(select(m.User).where(m.User.email == '240103049@sdu.edu.kz')).first()
        session.add(m.InaccuracyReport(author='240103049', message='My own report'))
        session.add(m.InaccuracyReport(author='240103052', message='Other account secret report'))
        session.commit()
    for tool, field in [('get_my_saved_places', 'locations'), ('get_my_preferences', 'avoid_stairs'),
                        ('get_my_schedule', 'lessons'), ('get_my_reports', 'reports')]:
        messages = enable(monkeypatch, [call(tool, {}), finish([])], intent={'get_my_saved_places':'saved_places', 'get_my_preferences':'preferences', 'get_my_schedule':'schedule', 'get_my_reports':'reports'}[tool])
        response = c.post('/assistant/query', headers=h, json={'question': 'My stored information'}).json()
        assert response['engine'] == 'openrouter'
        data = json.loads(messages[1][-1]['content'])
        assert field in data
        assert 'Other account secret report' not in json.dumps(data)
        if tool == 'get_my_reports':
            assert data['reports'][0]['message'] == 'My own report'
        if tool == 'get_my_schedule':
            assert data['repeats'] == 'weekly' and data['timezone'] == 'Asia/Almaty'


def test_name_available_without_provider(api_client):
    h = login(api_client, '240103052')
    expected = api_client.get('/users/me', headers=h).json()['full_name']
    response = api_client.post('/assistant/query', headers=h, json={'question': 'What is my name?'}).json()
    assert expected in response['answer']


def test_a_model_that_keeps_searching_is_made_to_answer(monkeypatch):
    calls = []
    def complete(config, history, remaining, final=False):
        calls.append(final)
        if len(calls) == 1:
            return {'role': 'assistant', 'tool_calls': [{'id': 'a', 'function': {'name': 'assess_campus_request',
                    'arguments': '{"status": "in_scope", "intent": "location"}'}}]}
        name = 'present_answer' if final else 'search_campus'
        args = {'answer': 'Canteen', 'location_ids': [], 'needs_clarification': False, 'route_requested': False} if final else {'query': 'coffee'}
        return {'role': 'assistant', 'tool_calls': [{'id': str(len(calls)), 'function': {'name': name, 'arguments': json.dumps(args)}}]}
    monkeypatch.setattr(ai, 'request_completion', complete)
    result = ai.run('coffee?', [], lambda *args: {'locations': []}, lambda args: {'answered': args['answer']}, ai.Settings('fake'))
    assert result == {'answered': 'Canteen'} and calls[-1] is True and calls.count(True) <= 2


def test_model_written_answer_is_shown_and_cleaned(api_client, monkeypatch):
    enable(monkeypatch, [call('search_campus', {'query': 'Library'}),
                         finish([2], 'The **Library** is in your block.\n\n\n\nIt is a quiet place to study.')])
    result = api_client.post('/assistant/query', json={'question': 'Where can I study quietly?'}).json()
    assert result['engine'] == 'openrouter' and result['location']['id'] == 2
    assert result['answer'] == 'The Library is in your block.\n\nIt is a quiet place to study.'


@pytest.mark.parametrize('answer', ['I called search_campus and found it.', 'Use location_ids [2].',
                                    '```python\nprint(1)\n```', '<script>alert(1)</script>'])
def test_leaky_or_code_answers_fall_back_to_server_wording(api_client, monkeypatch, answer):
    enable(monkeypatch, [call('search_campus', {'query': 'Library'}), finish([2], answer)])
    result = api_client.post('/assistant/query', json={'question': 'Where is the library?'}).json()
    assert result['engine'] == 'openrouter' and result['location']['id'] == 2
    assert result['answer'].startswith('Library')


def test_prompt_carries_current_almaty_time():
    prompt = ai.system_prompt(datetime(2026, 12, 14, 3, 5, tzinfo=timezone.utc))
    assert 'Current date and time: Monday 14 December 2026, 08:05 (Asia/Almaty).' in prompt


def test_one_answer_can_combine_tools_from_different_intents(api_client, monkeypatch):
    h = login(api_client)
    api_client.post('/students/me/timetable', headers=h,
                    json={'weekday': 0, 'starts': '08:30', 'ends': '09:20', 'course': 'INF 304', 'room': 'F202'})
    messages = enable(monkeypatch, [call('get_next_class', {}), call('get_campus_updates', {}),
                                    call('search_campus', {'query': 'Library'}),
                                    finish([2], 'Your next class is INF 304 in F202. The Library is nearby.')],
                      intent='next_class')
    result = api_client.post('/assistant/query', headers=h,
                             json={'question': 'Where is my next class, any news, and where can I study after?'}).json()
    assert result['engine'] == 'openrouter' and 'INF 304' in result['answer']
    assert 'updates' in json.loads(messages[2][-1]['content'])
    assert 'locations' in json.loads(messages[3][-1]['content'])


def test_app_help_uses_the_guide(api_client, monkeypatch):
    messages = enable(monkeypatch, [call('get_app_guide', {}),
                                    finish([], 'Open the Timetable page and choose Upload schedule with the portal PDF.')],
                      intent='app_help')
    result = api_client.post('/assistant/query', json={'question': 'How do I upload my timetable?'}).json()
    assert result['engine'] == 'openrouter' and 'Upload schedule' in result['answer']
    guide = json.loads(messages[1][-1]['content'])['guide']
    assert 'timetable' in guide and guide['timetable'] == m.APP_GUIDE['timetable']


def test_history_keeps_place_names_for_followups(api_client, monkeypatch):
    messages = enable(monkeypatch, [call('search_campus', {'query': 'Library'}), finish([2], 'The Library.'),
                                    call('get_location', {'location_id': 2}), finish([2], 'Hours are not confirmed.')])
    first = api_client.post('/assistant/query', json={'question': 'Library?'}).json()
    api_client.post('/assistant/query', json={'question': 'When does it close?',
                                               'conversation_id': first['conversation_id']})
    remembered = next(json.loads(msg['content']) for msg in messages[2] if msg.get('role') == 'assistant'
                      and msg.get('content') and msg['content'].startswith('{'))
    assert remembered['places'][0]['name'] == 'Library' and remembered['location_ids'] == [2]


@pytest.mark.parametrize('text', ['Your next class is INF 304 in F202.', 'Use Add class, then let me know.',
                                  'You can import your timetable from the portal PDF.'])
def test_everyday_words_are_not_mistaken_for_code(text):
    from app.assistant_answers import model_answer
    assert model_answer(text) == text


FOOD = {'Canteen', 'Canteen — Floor 3', 'Red Canteen', 'Food / drinks point'}


@pytest.mark.parametrize('query', ['canteen', 'Canteen', 'coffee', 'food'])
def test_food_searches_find_every_food_place_and_no_stairs(api_client, monkeypatch, query):
    messages = enable(monkeypatch, [call('search_campus', {'query': query}), finish([3])])
    api_client.post('/assistant/query', json={'question': 'Where can I eat?'})
    found = json.loads(messages[1][-1]['content'])['locations']
    assert {p['name'] for p in found} == FOOD
    assert all(p['category'] == 'Food' for p in found)


def test_stairs_still_found_when_asked_for(api_client, monkeypatch):
    messages = enable(monkeypatch, [call('search_campus', {'query': 'canteen stairs'}), finish([])])
    api_client.post('/assistant/query', json={'question': 'Where are the canteen stairs?'})
    found = json.loads(messages[1][-1]['content'])['locations']
    assert found and found[0]['category'] == 'Stairs'


def test_map_search_lists_services_before_their_stairs(api_client):
    names = [p['name'] for p in api_client.get('/search', params={'q': 'canteen'}).json()]
    assert names[0] == 'Canteen' and set(names[:4]) == FOOD


def test_listing_several_places_returns_cards_not_choices(api_client, monkeypatch):
    with Session(m.engine) as db:
        ids = [p.id for p in m.ranked_locations('food', db) if p.category == 'Food']
    enable(monkeypatch, [call('search_campus', {'query': 'food'}), finish(ids, 'There are four food places.')])
    result = api_client.post('/assistant/query', json={'question': 'canteen'}).json()
    assert {p['name'] for p in result['locations']} == FOOD and not result['choices']


def test_choices_mixing_two_parts_become_place_cards(api_client, monkeypatch):
    h = login(api_client)
    api_client.post('/students/me/timetable', headers=h,
                    json={'weekday': 0, 'starts': '08:30', 'ends': '09:20', 'course': 'INF 304', 'room': 'F202'})
    with Session(m.engine) as db:
        food = [p.id for p in m.ranked_locations('coffee', db) if p.category == 'Food'][:2]
    room = next(p['id'] for p in m.CAMPUS_MAP['places'] if p['map_key'] == 'f202')
    enable(monkeypatch, [call('get_next_class', {}), call('search_campus', {'query': 'coffee'}),
                         finish([room, *food], 'Your class is in F202. Coffee: Canteen or the food point.', clarification=True)],
           intent='next_class')
    result = api_client.post('/assistant/query', headers=h, json={'question': 'Next class and a coffee before it?'}).json()
    assert not result['needs_clarification'] and not result['choices']
    assert [p['id'] for p in result['locations']] == [room, *food]
