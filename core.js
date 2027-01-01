export const DEFAULT_ITEMS = ['證明', '結晶(100)', '結晶(300)', '結晶(500)'];
export const MAX_QUANTITY = 1000000;
export function names(value, label) {
  if (!Array.isArray(value) || value.length < 2 || value.length > 4 || value.some(n => typeof n !== 'string' || !n.trim() || n.trim().length > 30)) throw new Error(`${label}需要 2～4 個名稱，每個 1～30 字。`);
  const result = value.map(n => n.trim());
  if (new Set(result.map(n => n.toLocaleLowerCase())).size !== result.length) throw new Error(`${label}名稱不能重複。`);
  return result;
}
export function quantities(value) {
  if (!Array.isArray(value) || value.length !== 4 || value.some(n => !Number.isSafeInteger(n) || n < 0 || n > MAX_QUANTITY)) throw new Error(`數量請輸入 0～${MAX_QUANTITY.toLocaleString()} 的整數。`);
  return value;
}
export function validDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value) throw new Error('請選擇有效日期。');
  return value;
}
export const emptyTotals = (memberCount = 4) => Array.from({ length: 4 }, () => Array(memberCount).fill(0));
export function validNote(note = '') {
  if (typeof note !== 'string' || note.length > 2000) throw new Error('註解最多 2,000 字。');
  return note.trim();
}
export function newSave({ id, name, members, now = new Date().toISOString() }) {
  const people = names(members, '隊員');
  if (typeof name !== 'string' || name.trim().length > 60) throw new Error('存檔名稱最多 60 字。');
  return { id, name: name.trim() || people.join('・'), members: people, items: [...DEFAULT_ITEMS], totals: emptyTotals(people.length), next: [0, 0, 0, 0], count: 0, lastSeq: 0, version: 0, createdAt: now, updatedAt: now };
}
// A team that keeps playing after a draw first catches up the players who lost.
// Totals differ by at most one, so each plan has at most one catch-up group.
export function planRound(save, input) {
  const size = save.members.length;
  return quantities(input).map((amount, item) => {
    const totals = save.totals[item];
    const order = start => save.members.map((_, i) => (start + i) % size);
    let cursor = save.next[item];
    const minimum = Math.min(...totals);
    const lowest = order(cursor).filter(i => totals[i] === minimum);
    const catchUp = lowest.length < size && amount >= lowest.length ? lowest : [];
    if (catchUp.length) cursor = (catchUp.at(-1) + 1) % size;
    const remaining = amount - catchUp.length;
    const cycles = Math.floor(remaining / size);
    const tail = remaining % size;
    const eligible = tail ? (amount < lowest.length ? lowest : order(cursor)) : [];
    return { catchUp, cycles, cursor, tail, eligible };
  });
}

export function rollWinners(plans) {
  return plans.map(({ eligible, tail }) => {
    const pool = [...eligible];
    return Array.from({ length: tail }, () => {
      // Reject the excess values so even a three-person draw has equal odds.
      const byte = new Uint8Array(1);
      do { crypto.getRandomValues(byte); } while (byte[0] >= 256 - 256 % pool.length);
      return pool.splice(byte[0] % pool.length, 1)[0];
    });
  });
}

export function allocate(save, input, winners = null) {
  const plans = planRound(save, input);
  const next = [...save.next];
  if (winners !== null && (!Array.isArray(winners) || winners.length !== plans.length)) throw new Error('骰選資料不完整。');
  const allocations = plans.map(({ catchUp, cycles, cursor, tail, eligible }, item) => {
    const picked = winners === null ? eligible.slice(0, tail) : winners[item];
    if (!Array.isArray(picked) || picked.length !== tail || new Set(picked).size !== tail || picked.some(i => !eligible.includes(i))) {
      throw new Error(`${save.items[item]} 的得主人數或名單有誤。`);
    }
    const row = Array(save.members.length).fill(cycles);
    for (const person of [...catchUp, ...picked]) row[person]++;
    // Keep the original order among the people still owed an item.
    next[item] = tail ? eligible.find(i => !picked.includes(i)) : cursor;
    return row;
  });
  const totals = save.totals.map((row, item) => row.map((n, person) => {
    const sum = n + allocations[item][person];
    if (!Number.isSafeInteger(sum)) throw new Error('累計數量超過可精確計算範圍，請備份後建立新存檔。');
    return sum;
  }));
  return { allocations, totals, before: [...save.next], next, plans };
}

export function planText(members, plan, draw = false) {
  const { catchUp, cycles, cursor, tail, eligible } = plan;
  const parts = catchUp.map(i => members[i]);
  if (cycles) parts.push(sequenceText(members, cursor, cycles * members.length));
  if (tail) {
    if (draw) parts.push(`骰 ${tail} 份（${eligible.map(i => members[i]).join('、')}）`);
    else parts.push(...eligible.slice(0, tail).map(i => members[i]));
  }
  return parts.join(' → ') || '本輪 0 個，順序不變';
}
export function sequenceText(members, start, quantity) {
  if (!quantity) return '本輪 0 個，順序不變';
  const cycle = Array.from({ length: members.length }, (_, i) => members[(start + i) % members.length]);
  const whole = Math.floor(quantity / members.length), rest = quantity % members.length;
  if (!whole) return cycle.slice(0, rest).join(' → ');
  return `${cycle.join(' → ')}${whole > 1 ? `（${whole.toLocaleString()} 輪）` : ''}${rest ? ` → ${cycle.slice(0, rest).join(' → ')}` : ''}`;
}
export function localDate() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}
export function roundLabel(round) {
  return `${round.date.slice(5).replace('-', '')}(${round.dayRound})`;
}
export function roundRecord(save, seq, date, at, qty, note, result, winners) {
  const { allocations, before, plans } = result;
  const record = { saveId: save.id, seq, date, at, qty: [...qty], note, before, allocations };
  // Old normal rounds can still use sequenceText. A draw can leave gaps in the rotation.
  if (winners !== null && winners.some(row => row.length)) {
    record.winners = winners;
  }
  record.plans = plans;
  return record;
}
export function recordedText(members, round, item) {
  if (!round.plans) return sequenceText(members, round.before[item], round.qty[item]);
  const plan = round.plans[item];
  const winners = round.winners?.[item];
  if (!winners?.length) return planText(members, plan);
  const fixed = planText(members, { ...plan, tail: 0 });
  const prefix = plan.cycles || plan.catchUp.length ? fixed + ' → ' : '';
  return prefix + '骰中 ' + winners.map(i => members[i]).join('、');
}
export function compactRoundText(members, round) {
  const labels = ['證明', '(100)', '(300)', '(500)'];
  const parts = round.qty.flatMap((quantity, item) => {
    if (!quantity) return [];
    const recipients = Array.from({ length: members.length }, (_, offset) => (round.before[item] + offset) % members.length)
      .filter(person => round.allocations[item][person] > 0)
      .map(person => `${round.winners?.[item]?.includes(person) ? '骰' : ''}${members[person]}${round.allocations[item][person] > 1 ? `×${round.allocations[item][person]}` : ''}`);
    return [`${labels[item]}：${recipients.join('、')}`];
  });
  return `${roundLabel(round)}${parts.length ? ` ${parts.join('。 ')}。` : ''}`;
}
export function selectedRoundDate(value, automatic, today = localDate()) {
  return automatic ? today : value;
}
// Backups are untrusted: rebuild all derived values instead of trusting totals/pointers.
export function validateBackup(data, id) {
  if (!data || data.format !== 'abyss-cat-backup' || data.schema !== 1 || !data.save || !Array.isArray(data.rounds)) throw new Error('不是支援的 深淵貓本備份檔。');
  const save = newSave({ ...data.save, id, name: `${data.save.name || '匯入存檔'}`.slice(0, 60) });
  const days = new Map(), rounds = [];
  let previousSeq = 0;
  for (const raw of data.rounds) {
    if (!Number.isSafeInteger(raw.seq) || raw.seq <= previousSeq) throw new Error('備份的輪次順序不正確。');
    validDate(raw.date);
    if (typeof raw.at !== 'string' || !Number.isFinite(Date.parse(raw.at))) throw new Error('備份含有無效的時間。');
    const winners = raw.winners ?? null;
    const result = allocate(save, raw.qty, winners);
    const round = roundRecord(save, raw.seq, raw.date, raw.at, raw.qty, validNote(raw.note), result, winners);
    rounds.push(round);
    Object.assign(save, { totals: result.totals, next: result.next, count: save.count + 1, lastSeq: raw.seq });
    const day = days.get(raw.date) || { saveId: id, date: raw.date, count: 0, qty: [0, 0, 0, 0] };
    day.count++;
    round.dayRound = day.count;
    day.qty = day.qty.map((n, i) => n + raw.qty[i]);
    days.set(raw.date, day);
    previousSeq = raw.seq;
  }
  return { save, rounds, days: [...days.values()] };
}
