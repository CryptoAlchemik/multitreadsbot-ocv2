## Task 0: Branch setup + npm ci + baseline

**Files:**
- Modify: `package.json`
- Run: `npm ci`, `npm run build`, `npm test`

- [ ] **Step 1: Create migration branch**

```bash
cd /root/.local/share/opencode/worktree/9b0d5ef3d6c88e1207c4862deb2adf8359268027/lively-otter
git checkout -b feat/opencode-v2-migration
```

- [ ] **Step 2: Install existing dependencies**

```bash
npm ci
```

- [ ] **Step 3: Record baseline build status**

```bash
npm run build 2>&1 | tail -30
```

- [ ] **Step 4: Record baseline test status**

```bash
npm test 2>&1 | tail -30
```

- [ ] **Step 5: Swap SDK package**

In `package.json`, replace:
```json
"@opencode-ai/sdk": "^1.1.21"
```
with:
```json
"@opencode/client": "^2.0.22"
```

- [ ] **Step 6: Install new SDK**

```bash
npm install
```

Expected: `@opencode/client` installed, no peer-dep errors.

- [ ] **Step 7: Commit**

```bash
git add package.json package-lock.json
git commit -m "chore: swap @opencode-ai/sdk for @opencode/client v2"
```

---

