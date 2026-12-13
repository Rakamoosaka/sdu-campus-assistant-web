"""Turns the Final Project Document into the comments for the exam post: python3 make_comments.py"""
import html, re
from pathlib import Path

HERE = Path(__file__).parent
doc = (HERE / 'index.html').read_text()
text = lambda s: re.sub(r'\s+', ' ', html.unescape(re.sub(r'<[^>]+>', '', s))).strip()
# The defence is 10 minutes, so the post carries two tasks; the document keeps all of them.
CHOSEN = {
    'Task 3.2': 'Another way: turn on "Avoid stairs" in the account menu first, then plan the route to G302.',
    'Task 4.2': 'Another way: without the assistant, find the places to eat on the map (Task 4.1 in the Final Project Document).',
}
SAMPLE = 'https://github.com/Rakamoosaka/sdu-campus-assistant-web/raw/main/docs/final-project-document/sample-schedule.pdf'

# Story IDs per feature, from the features table.
stories = {}
for row in re.findall(r'<tr><td class="n">(\d+)</td>(.*?)</tr>', doc, re.S):
    cells = [text(c) for c in re.findall(r'<td[^>]*>(.*?)</td>', row[1], re.S)]
    stories[row[0]] = cells[2]

comments = []
comments.append("""LINKS — Project 1.14 · SDU Campus Assistant (group 05-P)

Working system: https://sdu-campus-assistant.onrender.com
API documentation: https://sdu-campus-assistant.onrender.com/api/docs
Source code: https://github.com/Rakamoosaka/sdu-campus-assistant-web
Project video: https://www.youtube.com/watch?v=BvxfaV3ozHo
User stories: https://docs.google.com/spreadsheets/d/1cWPIXJTGb9W5eztCalHqXZLjEMpzbncFcemlLoAowTs
Final Project Document (all 25 usability tasks): https://github.com/Rakamoosaka/sdu-campus-assistant-web/blob/main/docs/final-project-document/Project%201.14%20final%20project%20document%20-%2005P.pdf

The site is on a free plan: after 15 minutes without visitors it sleeps, and the first page can take up to a minute to open. After that it works at normal speed.""")

comments.append("""LOGIN CREDENTIALS (test accounts, password Campus123! for all)

Administrator: 240000002
Teacher: 240000001
Student: 240103049
Student: 240103050
Student: 240103051
Student: 240103052
Student: 240103053
Visitor (guest): no account, press "Continue as guest" on the sign-in page

Both usability tasks below work as a guest, with no account. The accounts are for trying the student, teacher and administrator views.""")

feature = None
for block in re.split(r'(?=<h2>)|(?=<table class="task">)', doc[doc.index('<h1 class="new-page">5.'):]):
    h = re.match(r'<h2>Feature (\d+)\. (.*?)</h2>', block)
    if h:
        feature = (h.group(1), text(h.group(2)))
        continue
    if not block.startswith('<table class="task">'):
        continue
    rows = dict((text(k), text(v)) for k, v in re.findall(r'<tr[^>]*><th>(.*?)</th><td>(.*?)</td></tr>', block, re.S))
    number = next(k for k in rows if k.startswith('Task '))
    if number not in CHOSEN:
        continue
    task = rows['Task'].replace('(link in section 3)', '(' + SAMPLE + ')')
    task = task.replace('(any of the five, or the one from Task 1.2)', '(any of the five student accounts, or the one from Task 1.2)')
    outcome = rows['Expected outcome'].replace('lists the same four places with their hours',
        'lists the four places to eat with their hours: Canteen, Canteen – Floor 3, Food / drinks point and Red Canteen')
    role = rows['User role'].replace('your own account', 'your own student account')
    comments.append(f"""{number.upper()} · Feature {feature[0]}: {feature[1]} ({stories[feature[0]]})
{rows[number]}

User role: {role}
Task: {task}
Expected outcome: {rows['Expected outcome']}
{CHOSEN[number]}""")

out = ('\n\n' + '=' * 60 + '\n\n').join(f'COMMENT {i + 1}\n\n{c}' for i, c in enumerate(comments))
(HERE / 'exam-post-comments.txt').write_text(
    'Comments for the final exam post, one per block, in this order: links, logins, then one usability task each.\n'
    'Copy the text under each "COMMENT n" line (not the line itself).\n\n' + '=' * 60 + '\n\n' + out + '\n')
print(len(comments), 'comments')
