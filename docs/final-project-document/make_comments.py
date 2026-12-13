"""Turns the Final Project Document into the comments for the exam post: python3 make_comments.py"""
import html, re
from pathlib import Path

HERE = Path(__file__).parent
doc = (HERE / 'index.html').read_text()
text = lambda s: re.sub(r'\s+', ' ', html.unescape(re.sub(r'<[^>]+>', '', s))).strip()
SAMPLE = 'https://github.com/Rakamoosaka/sdu-campus-assistant-web/raw/main/docs/final-project-document/sample-schedule.pdf'
DOCUMENT = ('https://github.com/Rakamoosaka/sdu-campus-assistant-web/blob/main/docs/final-project-document/'
            'Project%201.14%20final%20project%20document%20-%2005P.pdf')
# The defence is 10 minutes, so the post carries two tasks; the document has one per feature.
CHOSEN = ['Task 3', 'Task 4']

comments = [f"""LINKS — Project 1.14 · SDU Campus Assistant (group 05-P)

Working system: https://sdu-campus-assistant.onrender.com
API documentation: https://sdu-campus-assistant.onrender.com/api/docs
Source code: https://github.com/Rakamoosaka/sdu-campus-assistant-web
Project video: https://www.youtube.com/watch?v=BvxfaV3ozHo
User stories: https://docs.google.com/spreadsheets/d/1cWPIXJTGb9W5eztCalHqXZLjEMpzbncFcemlLoAowTs
Final Project Document (a usability task for each of the 10 features): {DOCUMENT}

The site is on a free plan: after 15 minutes without visitors it sleeps, and the first page can take up to a minute to open. After that it works at normal speed.""",
"""LOGIN CREDENTIALS (test accounts, password Campus123! for all)

Administrator: 240000002
Teacher: 240000001
Student: 240103049
Student: 240103050
Student: 240103051
Student: 240103052
Student: 240103053
Visitor (guest): no account, press "Continue as guest" on the sign-in page

Both usability tasks below work as a guest, with no account. The accounts are for trying the student, teacher and administrator views."""]

for block in re.findall(r'<table class="task">(.*?)</table>', doc, re.S):
    title = re.search(r'<tr class="title"><th>(.*?)</th><td>(.*?)</td></tr>', block)
    number, name = text(title.group(1)), text(title.group(2))
    if number not in CHOSEN:
        continue
    rows = dict((text(k), text(v)) for k, v in re.findall(r'<tr><th>(.*?)</th><td>(.*?)</td></tr>', block, re.S))
    feature = re.sub(r'^\d+\. ', '', rows['Feature'])
    lines = [f'{number.upper()} · Feature: {feature}', name, '',
             f"User role: {rows['User role']}",
             f"Task: {rows['Task'].replace('(link in section 3)', '(' + SAMPLE + ')')}",
             f"Expected outcome: {rows['Expected outcome']}"]
    if 'Another way' in rows:
        lines.append(f"Another way: {rows['Another way']}")
    comments.append('\n'.join(lines))

out = ('\n\n' + '=' * 60 + '\n\n').join(f'COMMENT {i + 1}\n\n{c}' for i, c in enumerate(comments))
(HERE / 'exam-post-comments.txt').write_text(
    'Comments for the final exam post, one per block, in this order: links, logins, then one usability task each.\n'
    'Copy the text under each "COMMENT n" line (not the line itself).\n\n' + '=' * 60 + '\n\n' + out + '\n')
print(len(comments), 'comments')
