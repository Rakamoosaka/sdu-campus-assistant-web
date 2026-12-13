"""Saved assistant chats: kept per account, listed newest first, private, and removable."""
from datetime import datetime, timedelta, timezone

from sqlmodel import Session
from app import main as m
from test_ai import login


def ask(c, h, question, chat=None):
    body = {'question': question, **({'conversation_id': chat} if chat else {})}
    response = c.post('/assistant/query', headers=h, json=body)
    assert response.status_code == 200
    return response.json()


def test_chat_is_saved_as_shown_and_listed(api_client):
    c = api_client; h = login(c)
    first = ask(c, h, 'Where is the library?')
    ask(c, h, 'Where can I print?', first['conversation_id'])
    other = ask(c, h, 'I feel sick')
    chats = c.get('/assistant/chats', headers=h).json()
    assert [chat['id'] for chat in chats] == [other['conversation_id'], first['conversation_id']]
    assert chats[1]['title'] == 'Where is the library?' and chats[1]['questions'] == 2
    saved = c.get(f"/assistant/chats/{first['conversation_id']}", headers=h).json()
    assert [item.get('user') for item in saved['messages'][::2]] == ['Where is the library?', 'Where can I print?']
    assert saved['messages'][1]['reply']['location']['name'] == 'Library'
    assert saved['messages'][3]['reply']['answer']


def test_picked_choice_is_saved_as_the_place_name(api_client):
    c = api_client; h = login(c)
    result = ask(c, h, 'directions to a lift')
    choice = result['choices'][0]
    c.post('/assistant/query', headers=h, json={'selection_id': choice['id'], 'context_id': result['context_id'],
                                                 'conversation_id': result['conversation_id']})
    saved = c.get(f"/assistant/chats/{result['conversation_id']}", headers=h).json()
    assert saved['messages'][2] == {'user': f"{choice['name']} · {choice['floor']}"}


def test_chats_are_private_to_their_account(api_client):
    c = api_client; h = login(c)
    chat = ask(c, h, 'Where is the library?')['conversation_id']
    other = login(c, '240103050')
    assert c.get('/assistant/chats', headers=other).json() == []
    assert c.get(f'/assistant/chats/{chat}', headers=other).status_code == 404
    assert c.delete(f'/assistant/chats/{chat}', headers=other).status_code == 404
    assert c.get('/assistant/chats').json() == []
    assert c.get(f'/assistant/chats/{chat}').status_code == 404
    assert c.get(f'/assistant/chats/{chat}', headers=h).status_code == 200


def test_deleted_chat_is_gone(api_client):
    c = api_client; h = login(c)
    chat = ask(c, h, 'Where is the library?')['conversation_id']
    assert c.delete(f'/assistant/chats/{chat}', headers=h).status_code == 204
    assert c.get('/assistant/chats', headers=h).json() == []
    assert c.post('/assistant/query', headers=h, json={'question': 'More', 'conversation_id': chat}).status_code == 404


def test_chats_last_thirty_days_from_the_latest_message(api_client):
    c = api_client; h = login(c)
    chat = ask(c, h, 'Where is the library?')['conversation_id']
    with Session(m.engine) as db:
        row = db.get(m.AssistantConversation, chat)
        assert timedelta(days=29) < m.as_utc(row.expires_at) - datetime.now(timezone.utc) <= timedelta(days=30)
        row.expires_at = datetime.now(timezone.utc) - timedelta(seconds=1)
        db.add(row); db.commit()
    assert c.get(f'/assistant/chats/{chat}', headers=h).status_code == 410
    assert c.get('/assistant/chats', headers=h).json() == []
    with Session(m.engine) as db:
        assert db.get(m.AssistantConversation, chat) is None


def test_guest_sessions_keep_their_own_chats(api_client):
    c = api_client
    guest = {'Authorization': 'Bearer ' + c.post('/auth/guest').json()['access_token']}
    chat = ask(c, guest, 'Where is the library?')['conversation_id']
    assert [item['id'] for item in c.get('/assistant/chats', headers=guest).json()] == [chat]
    other = {'Authorization': 'Bearer ' + c.post('/auth/guest').json()['access_token']}
    assert c.get('/assistant/chats', headers=other).json() == []
