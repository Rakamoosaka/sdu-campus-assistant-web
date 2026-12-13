from datetime import datetime, timedelta, timezone
from fastapi.testclient import TestClient
from sqlmodel import Session, select
from app import main as m


def login(client, who='240103049'):
    result=client.post('/auth/login',json={'sdu_id':who,'password':'Campus123!'})
    assert result.status_code==200
    return {'Authorization':'Bearer '+result.json()['access_token']}


def test_cookie_session_csrf_logout_and_replay(api_client):
    c=api_client
    result=c.post('/auth/login',json={'sdu_id':'240103049','password':'Campus123!'})
    cookie=result.headers['set-cookie']
    assert 'HttpOnly' in cookie and 'SameSite=lax' in cookie
    token=result.json()['access_token']
    csrf=c.get('/auth/csrf').json()['csrf_token']
    assert c.get('/users/me').json()['full_name']=='Yerassyl'
    assert c.put('/users/me/preferences',json={'accessible_routes':True}).status_code==403
    assert c.put('/users/me/preferences',headers={'X-CSRF-Token':csrf},json={'accessible_routes':True}).status_code==200
    assert c.post('/auth/logout',headers={'X-CSRF-Token':csrf}).status_code==200
    assert c.get('/users/me').status_code==401
    assert c.get('/users/me',headers={'Authorization':'Bearer '+token}).status_code==401


def test_invalid_duplicate_and_no_registration_admin(api_client):
    c=api_client
    for bad in ['123','abc123456','１２３４５６７８９']:
        assert c.post('/auth/register',json={'sdu_id':bad,'full_name':'New Person','password':'Campus123!'}).status_code==422
    body={'sdu_id':'299999991','full_name':'New Person','password':'Campus123!','role':'admin'}
    r=c.post('/auth/register',json=body)
    assert r.status_code==201 and r.json()['role']=='student'
    assert c.post('/auth/register',json=body).status_code==409
    assert c.post('/auth/login',json={'sdu_id':body['sdu_id'],'password':'wrong password'}).status_code==401
    assert c.post('/auth/register',json={**body,'sdu_id':'299999992','password':'short'}).status_code==422


def test_guest_restrictions_and_public_endpoints(api_client):
    c=api_client
    r=c.post('/auth/guest'); headers={'Authorization':'Bearer '+r.json()['access_token']}
    for path in ['/users/me/favorites','/students/me/timetable','/teachers/me/schedule','/admin/users','/admin/reports']:
        assert c.get(path,headers=headers).status_code==403,path
    assert c.post('/users/me/favorites/2',headers=headers).status_code==403
    assert c.delete('/users/me/favorites/2',headers=headers).status_code==403
    assert c.get('/reports/me',headers=headers).json()==[]
    assert c.get('/users/me/preferences',headers=headers).json()['saved_for']=='guest_session'
    for path in ['/locations','/campus-map','/routes?destination=2','/search?q=D201','/announcements']:
        assert c.get(path).status_code==200


def test_user_isolation_and_current_role_authorization(api_client):
    c=api_client; a=login(c); b=login(c,'240103050')
    assert c.post('/users/me/favorites/2',headers=a).status_code==201
    assert c.get('/users/me/favorites',headers=b).json()==[]
    assert c.put('/users/me/preferences',headers=a,json={'accessible_routes':True}).status_code==200
    assert c.get('/users/me/preferences',headers=b).json()['accessible_routes'] is False
    assert c.get('/admin/users',headers=a).status_code==403
    admin=login(c,'240000002')
    user=c.get('/users/me',headers=a).json()
    assert c.put(f"/admin/users/{user['id']}/roles",headers=admin,json={'role':'teacher'}).status_code==200
    assert c.get('/users/me',headers=a).json()['role']=='teacher'
    assert c.put(f"/admin/users/{user['id']}/roles",headers=admin,json={'role':'student'}).status_code==200
    # Startup must never overwrite an administrator's role edits.
    m.seed_database()
    assert c.get('/users/me',headers=a).json()['role']=='student'


def test_normalized_alias_typo_search_and_real_analytics(api_client):
    c=api_client; admin=login(c,'240000002')
    assert c.get('/admin/analytics',headers=admin).json()['total']==0
    for query,name in [('D201','D201'),('d 201','D201'),('libary','Library'),('first aid','Medical Point')]:
        results=c.get('/search',params={'q':query}).json()
        assert results[0]['name']==name,(query,results)
    assert c.get('/search?q=zzzznonexistentzzzz').json()==[]
    # Typing alone logs nothing; the page reports a search once it's finished.
    assert c.get('/admin/analytics',headers=admin).json()['total']==0
    library=c.get('/search?q=library').json()[0]['id']
    for body in [{'query':'Library','source':'map','results':2,'selected_location_id':library},
                 {'query':'gym','source':'finder','results':0},{'query':'gym','source':'map','results':0},
                 {'query':'x','source':'map','results':0},{'query':'gym','source':'assistant','results':0}]:
        assert c.post('/search/log',json=body).status_code==204
    data=c.get('/admin/analytics?days=7',headers=admin).json()
    assert data['total']==3 and data['top_places'][0]['name']=='Library'
    assert data['title']=='Last 7 days' and data['previous_label']=='the 7 days before'
    assert data['stats']=={'searches':3,'previous':0,'found':1,'no_results':2,'routes':0,'assistant_unanswered':0}
    # Every day of the period is listed, quiet ones included.
    assert len(data['daily'])==7 and data['daily'][-1][1]==3 and sum(n for _,n in data['daily'])==3
    assert data['assistant_gaps']==[]
    assert data['not_found']==[{'query':'gym','count':2}]
    assert any('“gym” (2×)' in line for line in data['summary'])
    assert data['todo'][0]['kind']=='missing' and data['todo'][0]['query']=='gym'
    # Teaching the word: searching it now finds the place, and it leaves the to-do list.
    medical=c.get('/search?q=first aid').json()[0]['id']
    assert c.post(f'/admin/locations/{medical}/aliases',headers=admin,json={'alias':'gym'}).status_code==200
    assert c.get('/search?q=gym').json()[0]['id']==medical
    assert c.get('/admin/analytics',headers=admin).json()['not_found']==[]
    c.post('/search/log',json={'query':'atm','source':'map','results':0})
    assert c.post('/admin/analytics/dismiss',headers=admin,json={'query':'ATM'}).status_code==204
    assert c.get('/admin/analytics',headers=admin).json()['not_found']==[]
    assert c.post('/admin/analytics/dismiss',json={'query':'x'}).status_code in (401,403)
    # Asking for a route is counted, once per request.
    c.get('/routes',params={'start':library,'destination':medical})
    routes=c.get('/admin/analytics',headers=admin).json()['top_routes']
    assert routes[0]['count']==1 and routes[0]['destination']


def test_assistant_recommendations_and_missing_facts(api_client):
    c=api_client
    for question,name in [('I feel sick','Medical Point'),('Where can I print?','Print & Stationery'),('Where will I print documents?','Print & Stationery'),('Can you tell me where d 201 is?','D201'),('I need a place to study','Library'),('Where is d 201?','D201')]:
        result=c.post('/assistant/query',json={'question':question}).json()
        assert result['location']['name']==name,result
    result=c.post('/assistant/query',json={'question':'What are the library opening hours?'}).json()
    assert 'Not confirmed' in result['answer']
    assert c.post('/assistant/query',json={'question':'Where can I park?'}).json()['location'] is None
    assert c.post('/assistant/query',json={'question':'a moon elevator'}).json()['location'] is None
    assert 'Log in' in c.post('/assistant/query',json={'question':'my next lesson'}).json()['answer']


def test_clarification_choices_context_and_ownership(api_client):
    c=api_client; a=login(c)
    result=c.post('/assistant/query',headers=a,json={'question':'directions to a lift'}).json()
    assert result['needs_clarification'] and len(result['choices'])>1
    selected=result['choices'][0]['id']
    selection={'context_id':result['context_id'],'selection_id':selected}
    resolved=c.post('/assistant/query',headers=a,json=selection).json()
    assert resolved['location']['id']==selected and resolved['action']=='route'
    b=login(c,'240103050')
    assert c.post('/assistant/query',headers=b,json=selection).status_code==422
    assert c.post('/assistant/query',headers=a,json={**selection,'selection_id':999}).status_code==422


CLASS={'weekday':0,'starts':'08:30','ends':'09:20','course':'INF 304','section':'04-P','kind':'practice','room':'F202'}


def test_next_class_repeats_weekly_in_campus_time(api_client):
    c=api_client; headers=login(c)
    assert c.get('/students/me/next-class',headers=headers).json() is None
    assert c.get('/students/me/timetable',headers=headers).json()==[]
    assert 'timetable is empty' in c.post('/assistant/query',headers=headers,json={'question':'my next class'}).json()['answer']
    late={**CLASS,'weekday':1,'starts':'09:30','ends':'10:20','course':'INF 376','room':'I 202'}
    for body in (CLASS,late): assert c.post('/students/me/timetable',headers=headers,json=body).status_code==201
    identity={'sub':'240103049','role':'student'}
    with Session(m.engine) as db:
        def coming(*when):
            item,start=m.upcoming_class(identity,db,datetime(*when,tzinfo=m.TZ))
            return item.course,start.strftime('%Y-%m-%d %H:%M')
        assert coming(2026,10,19,8,30)==('INF 304','2026-10-19 08:30')    # Monday, exactly at the start
        assert coming(2026,10,19,8,31)==('INF 376','2026-10-20 09:30')
        assert coming(2026,10,20,9,31)==('INF 304','2026-10-26 08:30')    # wraps to next week
        # 20:00 UTC on Sunday is already Monday in Almaty.
        item,start=m.upcoming_class(identity,db,datetime(2026,10,18,20,0,tzinfo=timezone.utc))
        assert (item.course,start.day)==('INF 304',19)
    answer=c.post('/assistant/query',headers=headers,json={'question':'my next class'}).json()
    assert answer['answer'].startswith('Your next class: INF') and answer['location']


def test_timetable_links_rooms_online_classes_and_unmapped_rooms(api_client):
    c=api_client; h=login(c); ids={p['map_key']:p['id'] for p in m.CAMPUS_MAP['places']}
    expected={'F202':(ids['f202'],False),'I 202':(ids['i202'],False),'I 110, I 111':(ids['i110_i111'],False),'I113':(ids['i112_i113'],False),
              'I 301':(ids['i301'],False),'VR 74':(None,True),'D113':(ids['bochka_2'],False),'C2':(ids['bochka_2_floor_2'],False),'H 01':(ids['h01'],False),'Z999':(None,False),'':(None,False)}
    classes=[{**CLASS,'weekday':i%6,'room':room} for i,room in enumerate(expected)]
    saved=c.put('/students/me/timetable',headers=h,json={'term':'2026-2027 1 term','classes':classes})
    assert saved.status_code==200
    assert {x['room']:(x['location_id'],x['online']) for x in saved.json()}==expected
    assert all(x['term']=='2026-2027 1 term' for x in saved.json())


def test_room_codes_are_found_in_block_i(api_client):
    for question,name in (('Where is I202?','I202'),('I 301','I301'),('where is I111','I110/I111'),('Freedom Lab','Freedom Lab')):
        assert api_client.post('/assistant/query',json={'question':question}).json()['location']['name']==name


def test_saved_preference_drives_routes_and_unavailable_canteen(api_client):
    c=api_client; h=login(c); ids={p['map_key']:p['id'] for p in m.CAMPUS_MAP['places']}
    assert c.put('/users/me/preferences',headers=h,json={'accessible_routes':True}).status_code==200
    path=c.get('/routes',headers=h,params={'destination':ids['d201'],'accessible':False}).json()
    assert path['avoid_stairs'] is True
    assert all(t['kind']=='lift' for t in path['transfers'])
    canteen=c.get('/routes',headers=h,params={'destination':ids['canteen_floor_3']}).json()
    assert canteen['status']=='schematic_draft' and all(t['kind']=='lift' for t in canteen['transfers'])
    assert c.get('/routes',headers=h,params={'destination':ids['stair_main_06']}).json()['status']=='no_step_free_route'
    assert c.get('/routes?destination=999999999',headers=h).json()['status']=='unmapped'


def test_s6_skip_s1_absent_disconnected_and_restricted():
    import copy
    campus=copy.deepcopy(m.CAMPUS_MAP)
    places={p['map_key']:p for p in campus['places']}
    assert 'stair_main_01' not in places
    assert all('stair_main_01' not in str(e) for e in campus['routing']['edges'])
    s6=[e for e in campus['routing']['edges'] if e.get('label') and '6' in e['label'] and e['kind']=='stairs']
    assert s6 and all({campus['routing']['node_floors'][e['a']],campus['routing']['node_floors'][e['b']]}=={1,3} for e in s6)
    places['d201']['access']='restricted'
    assert m.draft_route(campus,1,places['d201']['id'])['status']=='restricted'
    places['d201']['access']='public';campus['routing']['edges']=[]
    assert m.draft_route(campus,1,places['d201']['id'])['status']=='no_route'


def test_admin_edits_announcements_report_status_and_persistence(api_client):
    c=api_client; student=login(c); admin=login(c,'240000002')
    location=c.get('/locations/2').json();location.update(opening_hours='Sample test hours',contact='Not confirmed')
    assert c.put('/admin/locations/2',headers=student,json=location).status_code==403
    assert c.put('/admin/locations/2',headers=admin,json=location).status_code==200
    m.seed_database()
    assert c.get('/locations/2').json()['opening_hours']=='Sample test hours'
    report=c.post('/reports',headers=student,json={'message':'Please check these hours','location_id':2}).json()
    assert report['location_id']==2
    assert c.put(f"/admin/reports/{report['id']}",headers=admin,json={'status':'resolved'}).json()['status']=='resolved'
    assert c.get('/reports/me',headers=student).json()[0]['status']=='resolved'
    assert c.put(f"/admin/reports/{report['id']}",headers=admin,json={'status':'invalid'}).status_code==422
    news={'title':'Sample event','body':'Sample event details','location_id':2}
    result=c.post('/admin/announcements',headers=admin,json=news)
    assert result.status_code==201
    news['title']='Edited sample event'
    assert c.put(f"/admin/announcements/{result.json()['id']}",headers=admin,json=news).status_code==200
    assert any(row['title']==news['title'] for row in c.get('/announcements').json())
    assert c.post('/reports',headers=student,json={'message':'x','location_id':999999}).status_code==404


def test_cors_and_login_origin(api_client):
    c=api_client
    assert c.post('/auth/login',headers={'Origin':'https://evil.example'},json={'sdu_id':'240103049','password':'Campus123!'}).status_code==403
    result=c.options('/auth/login',headers={'Origin':'http://127.0.0.1:5173','Access-Control-Request-Method':'POST'})
    assert result.headers['access-control-allow-origin']=='http://127.0.0.1:5173'


def test_timetable_upload_replaces_and_edits_stay_private(api_client):
    c=api_client; a=login(c); b=login(c,'240103050'); url='/students/me/timetable'
    mine=c.post(url,headers=a,json=CLASS).json(); other=c.post(url,headers=b,json=CLASS).json()
    assert c.put(f"{url}/{mine['id']}",headers=b,json=CLASS).status_code==404
    assert c.delete(f"{url}/{mine['id']}",headers=b).status_code==404
    assert c.put(f"{url}/{mine['id']}",headers=a,json={**CLASS,'course':'Edited'}).json()['course']=='Edited'
    new=c.put(url,headers=a,json={'classes':[{**CLASS,'course':'Uploaded'}]}).json()
    assert [x['course'] for x in new]==['Uploaded']
    assert [x['id'] for x in c.get(url,headers=b).json()]==[other['id']]
    # A bad class keeps the saved timetable untouched.
    for bad in ({'course':' '},{'starts':'10:30','ends':'10:30'},{'starts':'25:00'},{'weekday':7},{'kind':'party'},{'room':'x'*61}):
        assert c.put(url,headers=a,json={'classes':[CLASS,{**CLASS,**bad}]}).status_code==422
    assert c.put(url,headers=a,json={'classes':[]}).status_code==422
    assert c.put(url,headers=a,json={'classes':[CLASS]*81}).status_code==422
    assert [x['course'] for x in c.get(url,headers=a).json()]==['Uploaded']
    assert c.delete(f"{url}/{new[0]['id']}",headers=a).json()=={'deleted':True}
    assert c.get(url,headers=a).json()==[]
    guest={'Authorization':'Bearer '+c.post('/auth/guest').json()['access_token']}; c.cookies.clear()
    assert c.put(url,headers=guest,json={'classes':[CLASS]}).status_code==403


def test_historical_saves_are_not_truncated_and_duplicates_do_not_take_slots(api_client):
    c=api_client; h=login(c); user=c.get('/users/me',headers=h).json()
    ids=[p['id'] for p in m.CAMPUS_MAP['places'][:7]]
    with Session(m.engine) as db:
        for location_id in [*ids[:4],ids[0]]:
            db.add(m.Favorite(user_id=user['id'],location_id=location_id))
        db.commit()
    assert c.post(f'/users/me/favorites/{ids[4]}',headers=h).status_code==201
    with Session(m.engine) as db:
        db.add(m.Favorite(user_id=user['id'],location_id=ids[5]));db.commit()
    m.seed_database()
    assert len(c.get('/users/me/favorites',headers=h).json())==6
    assert c.post(f'/users/me/favorites/{ids[6]}',headers=h).status_code==409
    assert c.delete(f'/users/me/favorites/{ids[0]}',headers=h).status_code==200
    assert len(c.get('/users/me/favorites',headers=h).json())==5
    assert c.delete(f'/users/me/favorites/{ids[1]}',headers=h).status_code==200
    assert c.post(f'/users/me/favorites/{ids[6]}',headers=h).status_code==201


def test_expired_browser_session_and_password_hash_survive_seed(api_client):
    c=api_client; h=login(c)
    import jwt
    token=jwt.decode(h['Authorization'][7:],m.JWT_SECRET,algorithms=['HS256'])
    with Session(m.engine) as db:
        account=db.exec(select(m.AuthAccount).where(m.AuthAccount.sdu_id=='240103049')).one()
        encoded=account.password_hash
        record=db.get(m.BrowserSession,token['jti']);record.expires_at=datetime.now(timezone.utc)-timedelta(seconds=1);db.add(record);db.commit()
    assert c.get('/users/me',headers=h).status_code==401
    m.seed_database()
    with Session(m.engine) as db:
        assert db.exec(select(m.AuthAccount).where(m.AuthAccount.sdu_id=='240103049')).one().password_hash==encoded


def test_swagger_auth_contract_and_same_origin_login(api_client):
    c=api_client
    assert c.get('/docs').status_code==200
    schema=c.get('/openapi.json').json()
    assert 'HTTPBearer' in schema['components']['securitySchemes']
    assert schema['paths']['/users/me']['get']['security']
    result=c.post('/auth/login',headers={'Origin':'http://testserver'},json={'sdu_id':'240103049','password':'Campus123!'})
    assert result.status_code==200
    h={'Authorization':'Bearer '+result.json()['access_token'],'Origin':'http://testserver'}
    assert c.put('/users/me/preferences',headers=h,json={'accessible_routes':True}).status_code==200


def test_concurrent_saves_never_exceed_five(api_client):
    from concurrent.futures import ThreadPoolExecutor
    c=api_client; h=login(c)
    ids=[p['id'] for p in m.CAMPUS_MAP['places'][:8]]
    def save(location_id):
        return c.post(f'/users/me/favorites/{location_id}',headers=h).status_code
    with ThreadPoolExecutor(max_workers=8) as pool:
        statuses=list(pool.map(save,ids))
    assert statuses.count(201)==5
    assert statuses.count(409)==3
    assert len(c.get('/users/me/favorites',headers=h).json())==5


def test_auto_login_opens_the_demo_admin_only_when_switched_on(api_client, monkeypatch):
    c=api_client; c.cookies.clear()
    assert c.get('/users/me').status_code==401
    monkeypatch.setattr(m,'AUTO_LOGIN','240000002')
    assert c.get('/users/me').json()['role']=='admin'
    token=c.get('/auth/csrf').json()['csrf_token']
    assert c.get('/admin/reports').status_code==200
    # Signing out stays signed out, so other accounts can be tried.
    assert c.post('/auth/logout',headers={'X-CSRF-Token':token}).status_code==200
    assert c.get('/users/me').status_code==401
    c.cookies.clear()
    c.cookies.set(m.COOKIE_NAME,'left over from an earlier database')
    assert c.get('/users/me').json()['role']=='admin'
    c.cookies.clear()
    assert c.get('/users/me',headers={'Authorization':'Bearer wrong'}).status_code==401
    monkeypatch.setattr(m,'AUTO_LOGIN','999999999')
    assert c.get('/users/me').status_code==401


def test_demo_data_fills_every_page_once_and_only_when_asked(api_client, monkeypatch):
    c = api_client
    assert c.get('/announcements').json() == []
    monkeypatch.setattr(m, 'DEMO_DATA', True)
    m.seed_database(); m.seed_database()
    news = c.get('/announcements').json()
    assert len(news) == 6 and news[0]['pinned'] and sum(1 for n in news if n['image_id']) == 3
    assert all(c.get(f"/announcement-images/{n['image_id']}").status_code == 200 for n in news if n['image_id'])
    admin = login(c, '240000002')
    states = [n['state'] for n in c.get('/admin/announcements', headers=admin).json()]
    assert states.count('scheduled') == 1 and states.count('expired') == 1
    reports = c.get('/admin/reports', headers=admin).json()
    assert len(reports) == 11 and {r['status'] for r in reports} == {'new', 'reviewing', 'resolved', 'rejected', 'withdrawn'}
    assert len(c.get('/admin/path-status', headers=admin).json()) == 2
    mine = c.get('/reports/me', headers=admin).json()
    assert len(mine) == 3 and any(r['reporter_unread'] for r in mine)
    assert len(c.get('/students/me/timetable', headers=admin).json()) == 10
    assert len(c.get('/users/me/favorites', headers=admin).json()) == 4
    insight = c.get('/admin/analytics?days=7', headers=admin).json()
    assert insight['top_places'][0]['name'] == 'Library' and insight['previous_total'] > 0
    assert insight['not_found'][0]['query'] == 'gym' and insight['top_routes'][0]['count'] == 12
    assert len(insight['summary']) >= 4 and insight['todo']


def test_attention_list_puts_the_biggest_problems_first():
    from datetime import datetime, timezone
    from types import SimpleNamespace as Row
    from zoneinfo import ZoneInfo
    from app import insights
    now = datetime.now(timezone.utc)
    searches = [Row(query=q, source='map', results=0, selected_location_id=None, created_at=now)
                for q, n in [('gym', 10), ('atm', 3), ('parking', 2)] for _ in range(n)]
    routes = [Row(start_location_id=1, destination_location_id=2, created_at=now)] * 6
    data = insights.build(searches, 0, routes, {1: 'Main Entrance', 2: 'H101'}, ZoneInfo('Asia/Almaty'), 7, set(),
                          lambda start, dest: ['part of it is blocked'])
    # A route asked for 6× outranks words searched 3× and 2×, whatever its kind.
    assert [(t['kind'], t['count']) for t in data['todo']] == [('missing', 10), ('route', 6), ('missing', 3), ('missing', 2)]
