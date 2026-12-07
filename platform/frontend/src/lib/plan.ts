// Util badge plan — dipakai Sidebar dan Topbar supaya label/carian trial konsisten.
export interface PlanBadge {
  label: string;
  className: string;
}

export function planBadge(plan: string, trialEndsAt: string | null): PlanBadge {
  if (plan === 'pro') return { label: 'Pro', className: 'plan-badge plan-badge--pro' };
  if (plan === 'enterprise') {
    return { label: 'Enterprise', className: 'plan-badge plan-badge--enterprise' };
  }

  let days: number | null = null;
  if (trialEndsAt) {
    const end = new Date(trialEndsAt).getTime();
    if (!Number.isNaN(end)) days = Math.ceil((end - Date.now()) / 86_400_000);
  }
  const label = days !== null ? `Trial ${days} hari` : 'Trial';
  return { label, className: 'plan-badge plan-badge--free' };
}
