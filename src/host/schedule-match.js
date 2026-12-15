/**
 * Schedule task identification helpers for DSH 0.3.x `dsh-schedule`.
 *
 * DSH's scheduler delivers messages with `source.kind === 'schedule'` and
 * embeds canonical task IDs in the reminder framing:
 *   - Single reminder:  `schedule_id_json: "schedule-..."`
 *   - Batch reminder:   `reminders_json: [{"schedule_id":"schedule-...", ...}]`
 */

/**
 * Extract all schedule task IDs from a DSH UserMessage if it is a schedule delivery.
 * @param {any} message
 * @returns {string[]}
 */
export function extractScheduleIdsFromMessage(message) {
  if (!message || message.source?.kind !== 'schedule') return [];
  const textParts = [];
  if (Array.isArray(message.content)) {
    for (const part of message.content) {
      if (part && part.type === 'text' && typeof part.text === 'string') {
        textParts.push(part.text);
      }
    }
  } else if (typeof message.content === 'string') {
    textParts.push(message.content);
  }
  const text = textParts.join('\n');
  if (!text) return [];

  const ids = [];

  const singleMatch = text.match(/^schedule_id_json:\s*(.+)$/m);
  if (singleMatch) {
    try {
      const parsed = JSON.parse(singleMatch[1].trim());
      if (typeof parsed === 'string' && parsed) ids.push(parsed);
    } catch {
      // Ignore malformed line.
    }
  }

  const batchMatch = text.match(/^reminders_json:\s*(.+)$/m);
  if (batchMatch) {
    try {
      const arr = JSON.parse(batchMatch[1].trim());
      if (Array.isArray(arr)) {
        for (const item of arr) {
          if (item && typeof item.schedule_id === 'string' && item.schedule_id && !ids.includes(item.schedule_id)) {
            ids.push(item.schedule_id);
          }
        }
      }
    } catch {
      // Ignore malformed JSON.
    }
  }

  return ids;
}

/**
 * Look up schedule catalog entries matching a target sessionId.
 * Prefers tasks with an active `pendingDelivery.targetSessionId === sessionId`,
 * then `target.sessionId === sessionId` (active first).
 *
 * @param {any[]} entries - Output of `ctx.schedule.catalog()`
 * @param {string} sessionId
 * @returns {any[]}
 */
export function findTasksForSession(entries, sessionId) {
  if (!Array.isArray(entries) || !sessionId) return [];

  const pending = [];
  const direct = [];
  const involved = [];

  for (const entry of entries) {
    const id = entry?.record?.id ?? entry?.id;
    if (!id) continue;
    const isActive = entry.status === 'active';
    const pendingId = entry?.pendingDelivery?.targetSessionId;
    const targetId = entry?.target?.sessionId;
    const involvedIds = Array.isArray(entry?.involvedSessionIds) ? entry.involvedSessionIds : [];

    if (pendingId === sessionId) {
      pending.push({ entry, isActive });
    } else if (targetId === sessionId) {
      direct.push({ entry, isActive });
    } else if (involvedIds.includes(sessionId)) {
      involved.push({ entry, isActive });
    }
  }

  const sortActiveFirst = (list) =>
    list
      .sort((a, b) => Number(b.isActive) - Number(a.isActive))
      .map((item) => item.entry);

  if (pending.length > 0) return sortActiveFirst(pending);
  if (direct.length > 0) return sortActiveFirst(direct);
  return sortActiveFirst(involved);
}

/**
 * Normalize a task entry from `ctx.schedule.catalog()` into a lightweight UI summary.
 * @param {any} entry
 */
export function summarizeScheduleEntry(entry) {
  const record = entry?.record ?? entry ?? {};
  const id = record.id ?? entry?.id ?? '';
  const target = entry?.target ?? {};
  return {
    id,
    title: typeof record.title === 'string' && record.title.trim() ? record.title.trim() : id,
    status: entry?.status ?? 'active',
    kind: record.kind ?? 'unknown',
    targetKind: target.kind ?? 'session',
    targetSessionId: target.sessionId ?? undefined,
    cwd: target.create?.cwd ?? undefined,
    scheduledAt: record.scheduledAt ?? undefined,
  };
}
