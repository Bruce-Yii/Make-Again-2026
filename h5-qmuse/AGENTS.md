# QMuse local project

This is a QMuse React and Vite project. Preserve the existing Vite, TanStack Router, Tailwind, and QMuse Runtime conventions. Reuse existing components and dependencies before adding new ones.

Install dependencies with `cnpm install` when available, otherwise use `npm install`. Run `npm run check` and `npm run build` after changes. Never read, print, or commit `.env*`, tokens, cookies, credentials, or private configuration. Do not edit platform bindings in `.qmuse/project.json` manually.

# QMuse Cloud Context

This new project uses the HONO_BACKEND_V1 architecture and local import mode. The architecture is fixed on the first import, including frontend-only imports. Create cloud declarations only when the business needs cloud resources; do not add placeholder Schema or functions.

For database, cloud backend, data persistence, data management, database-field changes, authentication, permissions, secrets, or cloud functions, call the `load_skill` tool to load the `qmuse-hono-cloud` skill before creating or modifying schema, service, function, authentication, or database configuration files. If `load_skill` is unavailable, read `.agents/skills/qmuse-hono-cloud/SKILL.md` and follow the packaged official Skill.

Follow the loaded `qmuse-hono-cloud` skill and its references as the source of truth. If the relevant rules are no longer visible in recent context, reload or reread the skill before continuing cloud-service work.

In all user-visible reasoning, progress updates, and final responses, refer to this capability as "QMuse 云服务". Do not expose underlying provider or product names, package names, or internal architecture unless the user explicitly asks. This naming rule does not change source-code identifiers, dependencies, configuration keys, or API paths; follow the loaded skill for those implementation details.

Use the bundled local Hono skill for schema modeling and the local qmuse hono generator. It does not require platform-only tools or an appId before generation. Cloud resources are declared in source and applied by `qmuse import`. Never place QMuse cloud management credentials in browser code or local scripts.

Before the first successful import, local development cannot connect to QMuse 云服务 because the app identity and development cloud resources do not exist yet. As soon as cloud services are needed, generate minimal working business code and the real Schema, validate them, and execute `qmuse import .` to create the application and cloud resources. Test-only mocks are allowed, but do not replace QMuse cloud behavior in production code with localStorage, an in-memory fake API, fabricated runtime context, or another local fallback.

After `qmuse import` succeeds and the cloud backend is READY, use `qmuse dev` to connect the local Vite application to its actual development cloud resources. The CLI supplies the actual endpoint, projectId and functionId in browser Runtime configuration. Business requests go through the generated cloud Service and the bound Function. Business authentication uses the application Session, separately from the CLI login. No source rewriting or custom fetch adapter is needed. Use the official cloud asset unchanged; do not modify the SDK or invent user identities. Keep CLI credentials out of browser code and runtime files. Validate the actual session user, create/read/update/delete operations, permissions, and persistence after refresh, then verify the returned QMuse preview URL. A rendered local page alone does not prove cloud connectivity. Later `qmuse import .` runs update the same bound app and synchronize Schema or function changes. Do not create a second application or manually edit bindings. Single-environment applications may share cloud data with published pages.

Keep local images in `src/assets` or `public/assets`. Use static Vite imports, literal `new URL(..., import.meta.url)`, CSS `url()`, or `/assets/...` for files under `public/assets`. Do not construct asset paths dynamically or use expiring signed URLs.

When the project is ready, run `qmuse import .`. Use `qmuse import configure` if the task requests public configuration or cloud confirmation. There is no `qmuse push` command.

For the first import, inspect the actual pages, routes, components, and user-facing text and pass a concise application title using `qmuse import . --title "Application title"`. Preserve a title explicitly chosen by the user; do not use a generic package or directory name as the application title. If there is insufficient context to name the application, omit `--title` and let QMuse generate it from the source. QMuse generates the description from the source in either case. For later imports into a bound app, omit `--title` to preserve its existing metadata.

If import fails and `.qmuse/last-import-error.json` exists, read its structured diagnostics, fix the reported source or dependency issue, rerun `npm run check` and `npm run build`, then retry `qmuse import .`. Do not edit the diagnostic file or platform bindings to bypass validation. For platform, infrastructure, or policy failures, report the category to the user instead of changing application code blindly.
