/**
 * Restore only an identity from a saved file. All displayed plan data comes
 * from the newly computed result, never from the imported plan snapshot.
 */
export function restorePlanSelection(result, savedId) {
  const plans = result?.status === 'ok' && Array.isArray(result.plans) ? result.plans : [];
  const best = plans[0] ?? null;
  if (savedId === undefined || savedId === null || savedId === '') {
    return {plan:best, restored:false, unavailable:false};
  }
  const selected = typeof savedId === 'string' ? plans.find(plan => plan?.id === savedId) : undefined;
  if (selected) return {plan:selected, restored:true, unavailable:false};
  return {plan:best, restored:false, unavailable:true};
}
