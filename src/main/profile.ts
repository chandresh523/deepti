import { session } from "electron";
import type { Session } from "electron";
import { SHARED_PARTITION } from "../domain/incognito";
import { downloads } from "./downloads";
import { installFontProtocol } from "./fontProtocol";

/** Sites such as Google block embedded browsers that announce "Electron". */
function presentAsChrome(ses: Session): void {
  const ua = ses.getUserAgent()
    .replace(/\s*Electron\/\S+/u, "")
    .replace(/\s*agent-browser\/\S+/u, "");
  if (ses.getUserAgent() !== ua) ses.setUserAgent(ua);
}

/** One profile for all tabs (like a normal browser) so logins/2FA carry over. */
export function sharedSession(): Session {
  const shared = session.fromPartition(SHARED_PARTITION, { cache: true });
  presentAsChrome(shared);
  installFontProtocol(shared);
  downloads.attach(shared, false);
  return shared;
}

/** Non-persistent, in-memory session (no `persist:` prefix) with the HTTP cache off. */
export function incognitoSession(partition: string): Session {
  const ses = session.fromPartition(partition, { cache: false });
  presentAsChrome(ses);
  installFontProtocol(ses);
  downloads.attach(ses, true);
  return ses;
}

/** Best-effort wipe of everything an incognito partition could hold. The session object itself cannot be freed. */
export async function wipeSession(ses: Session): Promise<void> {
  await Promise.allSettled([
    ses.clearStorageData(),
    ses.clearCache(),
    ses.clearAuthCache(),
    ses.clearHostResolverCache(),
    ses.closeAllConnections(),
  ]);
}
