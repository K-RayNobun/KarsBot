import re, os, sys
root = 'src'; bad = []
for dp, dn, fn in os.walk(root):
    if 'node_modules' in dp: continue
    for f in fn:
        if not f.endswith('.js'): continue
        p = os.path.join(dp, f); s = open(p).read()
        for m in re.finditer(r"require\(\s*'(\.[^']+)'\s*\)", s):
            target = os.path.normpath(os.path.join(dp, m.group(1)))
            if not (os.path.exists(target) or os.path.exists(target + '.js') or os.path.exists(os.path.join(target, 'index.js'))):
                line = s[:m.start()].count('\n') + 1
                bad.append(f"{p}:{line}: {m.group(1)}")
print("\n".join(bad) if bad else "ALL_REQUIRES_OK")
