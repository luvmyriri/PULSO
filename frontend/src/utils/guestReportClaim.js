export function guestClaimFromLocation({ state, search }) {
  const query = new URLSearchParams(search);
  const ticket = state?.claim?.ticket ?? (query.get('claim_ticket') || query.get('claim_id'));
  const code = state?.claim?.code ?? (query.get('claim_token') || query.get('token'));

  return typeof ticket === 'string' && ticket.trim() && typeof code === 'string' && code.trim()
    ? { ticket: ticket.trim(), code: code.trim() }
    : null;
}

export function residentSignInDestination(claim, returnTo) {
  if (claim) return { to: '/dashboard?tab=reports', state: { claim } };
  const knownRoute = returnTo === '/report' || /^\/updates\/\d+(?:\?lang=(?:en|fil))?$/.test(returnTo);
  return { to: knownRoute ? returnTo : '/dashboard' };
}
