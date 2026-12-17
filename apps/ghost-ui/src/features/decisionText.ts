import type { BrowserHandoff, Decision, DecisionKind, GoalProposal, SecureFormRequest, State, VaultContact, VaultItemKind } from '@ghost/contract';
import { toolLabels } from './toolLabels';

export const decisionLabel: Record<DecisionKind, string> = {
  approve_effect: '실행 승인', question: '답변 대기', accept_result: '결과 확인',
  document_review: '문서 검토', reconcile_effect: '결과 미확정',
};

export type BrowserEffectEvidence = {
  tool: string | null;
  actionLabel: string;
  site: string | null;
  siteHost: string | null;
  ref: string | null;
  verifiedTarget: string | null;
};

function siteHostOf(site: string | null): string | null {
  if (!site) return null;
  try { return new URL(site).host || site; } catch { return site; }
}

/**
 * Structured evidence for a generic browser `approve_effect` (e.g. `browser_click` gated by policy).
 * Specialized proposals (host command, checkout merchant, protected card fill, standing activity) keep their own previews.
 */
export function browserEffectEvidence(decision: Decision): BrowserEffectEvidence | null {
  if (decision.kind !== 'approve_effect' || !decision.proposal) return null;
  const proposal = decision.proposal;
  if (typeof proposal.command === 'string' || typeof proposal.merchant === 'string' || typeof proposal.itemTitle === 'string' || proposal.config) return null;
  const policy = proposal.policy && typeof proposal.policy === 'object' ? proposal.policy as { classification?: { tool?: unknown; target?: { kind?: unknown; id?: unknown } } } : null;
  const classification = policy?.classification;
  const policyTool = typeof classification?.tool === 'string' ? classification.tool : null;
  const titleTool = decision.title.startsWith('browser_') ? decision.title : null;
  const tool = policyTool?.startsWith('browser_') ? policyTool : titleTool;
  const isBrowserTarget = classification?.target?.kind === 'browser_origin';
  if (!tool && !isBrowserTarget) return null;
  const input = proposal.input && typeof proposal.input === 'object' ? proposal.input as Record<string, unknown> : null;
  const site = typeof proposal.origin === 'string' && proposal.origin.trim() ? proposal.origin.trim()
    : typeof proposal.url === 'string' && proposal.url.trim() ? proposal.url.trim()
    : isBrowserTarget && typeof classification?.target?.id === 'string' && classification.target.id.trim() ? classification.target.id.trim()
    : typeof input?.url === 'string' && input.url.trim() ? input.url.trim()
    : null;
  const ref = typeof input?.ref === 'string' && input.ref.trim() ? input.ref.trim() : null;
  const element = proposal.element && typeof proposal.element === 'object' ? proposal.element as { role?: unknown; name?: unknown } : null;
  const elName = typeof element?.name === 'string' ? element.name.trim() : '';
  const elRole = typeof element?.role === 'string' ? element.role.trim() : '';
  const description = typeof proposal.description === 'string' ? proposal.description.trim() : '';
  const verifiedTarget = description
    ? description
    : elName
      ? (elRole ? `「${elName}」 (${elRole})` : `「${elName}」`)
      : null;
  const tabAction = tool === 'browser_tabs' ? input?.action : null;
  const actionLabel = tabAction === 'new' ? '새 탭 열기' : tabAction === 'close' ? '탭 닫기'
    : tool ? (toolLabels[tool] ?? '브라우저 조작') : '브라우저 조작';
  return { tool, actionLabel, site, siteHost: siteHostOf(site), ref, verifiedTarget };
}

/** The owner-facing heading of one decision, replacing raw browser tool names with site and action. */
export function decisionTitle(decision: Decision, workTitle?: string): string {
  if (decision.kind === 'accept_result' && workTitle) return workTitle;
  const browser = browserEffectEvidence(decision);
  if (browser && (decision.title === browser.tool || decision.title.startsWith('browser_'))) {
    return browser.siteHost ? `${browser.siteHost} · ${browser.actionLabel}` : browser.actionLabel;
  }
  return decision.title;
}

/** A result to accept is named by its Work; browser effects by site and action; every other decision by its own title. */
export function decisionHeading(decision: Decision, state: State): string {
  const work = decision.kind === 'accept_result' && decision.workId ? state.works.find(item => item.id === decision.workId) : undefined;
  return decisionTitle(decision, work?.title);
}

/** Chip text for the two question shapes that need more than a typed answer. */
export const secureFormLabel = '금고 요청';
export const browserHandoffLabel = '브라우저 대기';
export const goalProposalLabel = '목표 제안';

/** An owner-only goal proposal uses the ordinary question options. */
export function goalProposal(decision: Decision): GoalProposal | null {
  const goal = decision.kind === 'question' ? decision.proposal?.goal : undefined;
  return goal !== null && typeof goal === 'object' && typeof (goal as GoalProposal).title === 'string' ? goal as GoalProposal : null;
}

/** An acceptance or reconciliation is not permission to perform an action. */
export function settledDecisionLabel(decision: Decision): string {
  switch (decision.state) {
    case 'pending': return decisionChip(decision);
    case 'cancelled': return '취소됨';
    case 'answered': return '답변함';
  }
  const approved = decision.state === 'approved';
  switch (decision.kind) {
    case 'accept_result': return approved ? '결과 수용' : '수정 요청';
    case 'reconcile_effect': return approved ? '실행됨으로 확인' : '실행되지 않음으로 확인';
    case 'approve_effect': return approved ? '실행 승인' : '실행 거부';
    case 'document_review': return approved ? '저장 승인' : '저장 거부';
    case 'question': return approved ? '승인됨' : '거부됨';
  }
}

/** The chip of one decision: a question reads its proposal shape, every other kind its own label. */
export function decisionChip(decision: Decision): string {
  if (decision.kind !== 'question') return decisionLabel[decision.kind];
  return goalProposal(decision) ? goalProposalLabel : secureFormProposal(decision) ? secureFormLabel : browserHandoffProposal(decision) ? browserHandoffLabel : decisionLabel.question;
}

/**
 * How hard a decision asks for the owner (2026-11-12): `calm` for a checked result or a page to review,
 * `urgent` for what only the owner can answer, `authority` for running something on their behalf or a vault value.
 * Urgent and authority cards come before calm ones; the card's kind mark wears the matching state color.
 */
export type DecisionTone = 'calm' | 'urgent' | 'authority';

export function decisionTone(decision: Decision): DecisionTone {
  if (decision.kind === 'accept_result' || decision.kind === 'document_review') return 'calm';
  if (decision.kind === 'approve_effect' || secureFormProposal(decision)) return 'authority';
  return 'urgent';
}

/** The completion answer a browser handoff suggests; it goes through the ordinary answer path. */
export const handoffDoneAnswer = '다 했어요';
export const returnBrowserAnswer = (note = '') =>
  '브라우저를 돌려줬어요. 현재 화면을 다시 확인한 뒤 이어가세요.' + (note.trim() ? '\n' + note.trim() : '');

const vaultKinds: readonly VaultItemKind[] = ['login', 'card', 'contact', 'secret', 'api'];

/** `proposal.secureForm` of a `question`: the owner answers through the vault, never in chat. Null otherwise. */
export function secureFormProposal(decision: Decision): SecureFormRequest | null {
  const request = decision.kind === 'question' ? decision.proposal?.secureForm : undefined;
  return request !== null && typeof request === 'object' && vaultKinds.includes((request as SecureFormRequest).kind)
    ? request as SecureFormRequest : null;
}

/** `proposal.browserHandoff` of a `question`: a visible Chrome window on this Mac waits for the owner. Null otherwise. */
export function browserHandoffProposal(decision: Decision): BrowserHandoff | null {
  const handoff = decision.kind === 'question' ? decision.proposal?.browserHandoff : undefined;
  return handoff !== null && typeof handoff === 'object' ? handoff as BrowserHandoff : null;
}

/** Every field a secure form collects; a kind reads only its own. */
export type SecureFormValues = {
  origin: string;
  username: string; password: string; totp: string;
  cardNumber: string; cardExpiry: string; cardCvc: string; cardName: string;
  contactName: string; contactPhone: string; contactEmail: string; contactAddress: string;
  contactAddressDetail: string; contactPostalCode: string;
  value: string;
};

export const emptySecureForm: SecureFormValues = {
  origin: '',
  username: '', password: '', totp: '',
  cardNumber: '', cardExpiry: '', cardCvc: '', cardName: '',
  contactName: '', contactPhone: '', contactEmail: '', contactAddress: '',
  contactAddressDetail: '', contactPostalCode: '',
  value: '',
};

const trim = (value: string) => value.trim();

/**
 * The exact body a secure-form submit posts to `/api/vault/requests/:decisionId`:
 * `kind` (the host rejects a mismatch), the item fields of that kind, and `save`.
 * Passwords and secret values stay verbatim (scopes can be part of a secret);
 * every other field is trimmed. A login without a requested origin carries the
 * typed `origin`. Pure; tests pin it.
 */
export function secureFormBody(request: SecureFormRequest, values: SecureFormValues, save: boolean):
  { body: Record<string, unknown> } | { error: string } {
  if (request.kind === 'login') {
    const username = trim(values.username);
    if (!username) return { error: '사용자 이름을 입력해 주세요.' };
    if (!values.password) return { error: '비밀번호를 입력해 주세요.' };
    const totp = trim(values.totp);
    const origin: Record<string, unknown> = request.origin ? {} : { origin: trim(values.origin) };
    if (!request.origin && !origin.origin) return { error: 'https://로 시작하는 주소를 입력해 주세요.' };
    return { body: { kind: request.kind, username, password: values.password, ...(totp ? { totp } : {}), ...origin, save } };
  }
  if (request.kind === 'card') {
    const number = trim(values.cardNumber), expiry = trim(values.cardExpiry), cvc = trim(values.cardCvc), name = trim(values.cardName);
    if (!number || !expiry || !cvc || !name) return { error: '카드 번호와 유효기간, CVC, 이름을 입력해 주세요.' };
    return { body: { kind: request.kind, card: { number, expiry, cvc, name }, save } };
  }
  if (request.kind === 'contact') {
    const contact: VaultContact = {
      ...(trim(values.contactName) ? { name: trim(values.contactName) } : {}),
      ...(trim(values.contactPhone) ? { phone: trim(values.contactPhone) } : {}),
      ...(trim(values.contactEmail) ? { email: trim(values.contactEmail) } : {}),
      ...(trim(values.contactAddress) ? { address: trim(values.contactAddress) } : {}),
      ...(trim(values.contactAddressDetail) ? { addressDetail: trim(values.contactAddressDetail) } : {}),
      ...(trim(values.contactPostalCode) ? { postalCode: trim(values.contactPostalCode) } : {}),
    };
    if (!Object.keys(contact).length) return { error: '한 항목 이상 입력해 주세요.' };
    return { body: { kind: request.kind, contact, save } };
  }
  if (request.kind === 'api') {
    const username = trim(values.username);
    if (!values.value) return { error: '값을 입력해 주세요.' };
    const origin: Record<string, unknown> = request.origin ? {} : { origin: trim(values.origin) };
    if (!request.origin && !origin.origin) return { error: 'https://로 시작하는 주소를 입력해 주세요.' };
    return { body: { kind: request.kind, ...(username ? { username } : {}), value: values.value, ...origin, save } };
  }
  if (!values.value) return { error: '값을 입력해 주세요.' };
  return { body: { kind: request.kind, value: values.value, save } };
}
