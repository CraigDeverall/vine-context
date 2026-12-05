### Setup checks vine is reachable after installing it

`vine setup` now checks that `vine` is on your PATH after `npm install -g`, and says how to fix it when npm's global folder isn't on your PATH or an older vine comes first. When `vine` isn't on your PATH, the lines it prints for other agents start vine with `npx -y vine-context mcp` instead of a bare `vine` that wouldn't start. The guide says what to do when an agent such as opencode can't start `vine`.
