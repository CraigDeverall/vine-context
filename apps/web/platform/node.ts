// The rest of the Node built-ins that vine's host imports (os, url,
// child_process, module, dgram, http): what a browser can answer, answered,
// and the rest refused by name, so a call that matters is found, not lost.
const refuse = (name: string) => () => {
  throw new Error(`${name} is not available in a browser`);
};

// os
export const homedir = () => "/";
export const tmpdir = () => "/tmp";
export const hostname = () => "browser";
export const platform = () => "browser";
export const type = () => "Browser";
export const release = () => "";
export const arch = () => "wasm";
export const userInfo = () => ({ username: "" });
export const networkInterfaces = () => ({});
export const EOL = "\n";

// url
export const fileURLToPath = (u: string | URL) => decodeURIComponent(new URL(String(u)).pathname);
export const pathToFileURL = (p: string) => new URL(`file://${p}`);

// child_process: vine asks git and the OS for a name, and the keychain for a TURN secret. A browser has none of them.
function noProcess(): never {
  throw Object.assign(new Error("no processes in a browser"), { code: "ENOENT" });
}
export const execFileSync = noProcess;
export const execSync = noProcess;
export const spawnSync = () => ({ status: 1, stdout: "", stderr: "", error: new Error("no processes in a browser") });
export const spawn = refuse("spawn");

// module: only the native embedder is loaded this way, and a browser uses another.
export const createRequire = () => Object.assign(refuse("require"), { resolve: refuse("require.resolve") });

// dgram, http: the network check and the localhost page server.
export const createSocket = refuse("dgram.createSocket");
export const createServer = refuse("http.createServer");

export default {};
