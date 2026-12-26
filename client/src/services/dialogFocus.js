const controls = 'a[href],button,input:not([type="hidden"]),select,textarea,[tabindex]';

export function dialogControls(dialog) {
  if (!dialog) return [];
  return [...dialog.querySelectorAll(controls)].filter(element => {
    if (element.tabIndex < 0 || element.matches(':disabled') || element.closest('[hidden],[inert],[aria-hidden="true"]')) return false;
    for (let node = element; node; node = node.parentElement) {
      const style = window.getComputedStyle(node);
      if (style.display === 'none' || style.visibility === 'hidden') return false;
    }
    return true;
  });
}

export function trapDialogTab(event, dialog, targets = dialogControls(dialog)) {
  const first = targets[0];
  const last = targets.at(-1);
  const active = document.activeElement;
  if (targets.includes(active) && active !== (event.shiftKey ? first : last)) return;
  event.preventDefault();
  ((event.shiftKey ? last : first) || dialog)?.focus();
}
