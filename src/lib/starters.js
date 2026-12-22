import { parseTree } from "./treeParser.js";

// Folder structures only: the files are created empty.
const STARTERS = {
  "React + Vite": `
public/
src/
  assets/
  components/
  hooks/
  lib/
  pages/
  App.jsx
  index.css
  main.jsx
.gitignore
index.html
package.json
README.md
vite.config.js`,
  "Next.js (App Router)": `
public/
src/
  app/
    api/
    globals.css
    layout.tsx
    page.tsx
  components/
    ui/
  hooks/
  lib/
    utils.ts
  types/
.env.example
.gitignore
next.config.ts
package.json
README.md
tsconfig.json`,
  "Tauri + Vite": `
public/
src/
  components/
  lib/
  main.js
  style.css
src-tauri/
  capabilities/
    default.json
  icons/
  src/
    commands.rs
    lib.rs
    main.rs
  build.rs
  Cargo.toml
  tauri.conf.json
.gitignore
index.html
package.json
README.md
vite.config.js`,
  "React Native": `
android/
ios/
src/
  assets/
  components/
  hooks/
  navigation/
  screens/
  services/
  App.tsx
.gitignore
app.json
index.js
package.json
README.md
tsconfig.json`,
  "Node.js API": `
src/
  config/
  controllers/
  middleware/
  models/
  routes/
  services/
  utils/
  app.js
  server.js
tests/
.env.example
.gitignore
package.json
README.md`,
  "Python package": `
docs/
src/
  my_package/
    __init__.py
    main.py
tests/
  test_main.py
.gitignore
pyproject.toml
README.md`,
  "Static website": `
css/
  style.css
images/
js/
  main.js
index.html
README.md`,
};

export const starters = Object.entries(STARTERS).map(([name, text]) => ({
  id: `starter:${name}`,
  name,
  builtIn: true,
  entries: parseTree(text).entries,
}));
