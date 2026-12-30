"""Lists what a build and a preview node wrote, from an strace log: writes.py <log> <first build pid> <first node pid>."""
import collections, re, sys

log, build, node = sys.argv[1], int(sys.argv[2]), int(sys.argv[3])
found = {'build': collections.Counter(), 'node': collections.Counter()}
servers = {}
for line in open(log, encoding='utf8', errors='replace'):
    m = re.match(r'(\d+)\s+(\w+)\((.*)', line)
    if not m:
        continue
    pid, call, rest = int(m[1]), m[2], m[3]
    if call == 'execve':
        continue
    if call in ('open', 'openat') and not re.search(r'O_(WRONLY|RDWR|CREAT)', rest):
        continue
    failed = re.search(r'= -1 (\w+)', rest)
    if failed and failed[1] not in ('EACCES', 'EPERM', 'EROFS'):
        continue
    if pid < build:
        continue
    who = 'node' if pid >= node else 'build'
    for path in re.findall(r'"([^"]*)"', rest) or [rest[:60]]:
        p = re.sub(r'[0-9a-f]{8}-[0-9a-f-]{27}', '<id>', path)
        p = p.replace('/app/data/.cms/sample-site/', '')
        parts = p.split('/')
        depth = 6 if p.startswith('worktrees') else 4
        p = '/'.join(parts[:depth]) + ('/...' if len(parts) > depth else '')
        found[who][(call, p, failed[1] if failed else '')] += 1
for who, rows in found.items():
    print('==', who)
    for (call, p, error), n in sorted(rows.items(), key=lambda r: r[0][1]):
        print(f'{n:5} {call:10} {p} {error}')
