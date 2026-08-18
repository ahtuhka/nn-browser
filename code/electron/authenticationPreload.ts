import { contextBridge } from "electron";
import { suppressAutomaticPasskeyMediation } from "./passkeyMediation";

// Keep this auth-only preload separate from pageAgentPreload. Google OAuth needs the
// clean BrowserWindow path in BrowserHost; this one narrow shim only prevents Windows
// from opening an unsolicited conditional-passkey chooser during ordinary sign-in.
contextBridge.executeInMainWorld({ func: suppressAutomaticPasskeyMediation });
