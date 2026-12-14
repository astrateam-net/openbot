// Only the workspace web build defines this constant. Native clients use the ticket URL.
declare const __ASTRA_WORKSPACE_WEB__: boolean;

export function workspaceSignalUrl(input: string, origin: string): string {
  const ticket = new URL(input);
  const target = new URL(origin);
  if (
    !["ws:", "wss:"].includes(ticket.protocol) ||
    ticket.pathname !== "/v1/signal" ||
    ticket.username ||
    ticket.password ||
    ticket.hash ||
    target.protocol !== "https:" ||
    target.username ||
    target.password
  ) {
    throw new Error("Invalid workspace Signal endpoint");
  }
  target.protocol = "wss:";
  target.pathname = "/v1/signal";
  target.search = ticket.search;
  target.hash = "";
  return target.href;
}

export function openWorkspaceSignal(input: string): WebSocket {
  const web = typeof __ASTRA_WORKSPACE_WEB__ !== "undefined" && __ASTRA_WORKSPACE_WEB__;
  return new WebSocket(web ? workspaceSignalUrl(input, window.location.origin) : input);
}
