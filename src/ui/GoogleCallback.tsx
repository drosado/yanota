import { useEffect } from 'react';
import { GOOGLE_AUTH_CHANNEL } from './googleAccounts';

/** Google's sign-in returns here, in the window yanota opened: hand the result to yanota and close. */
export function GoogleCallback() {
  useEffect(() => {
    const channel = new BroadcastChannel(GOOGLE_AUTH_CHANNEL);
    channel.postMessage({ fragment: window.location.hash });
    channel.close();
    // Drop the token from the address bar and history.
    history.replaceState(null, '', window.location.pathname);
    window.close();
  }, []);
  return <div className="page">Signed in to Google. You can close this window.</div>;
}
