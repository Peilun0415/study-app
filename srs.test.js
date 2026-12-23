// 記憶曲線排程（srs.js）的測試：node --test srs.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('./srs.js');

const NOW = new Date(2026, 11, 23, 15, 0).getTime();
const TODAY = new Date(2026, 11, 23).getTime();
const D = n => new Date(2026, 11, 23 + n).getTime();
let seq = 0;
const mk = (word, props = {}) => ({ word, level: 1, index: ++seq, wrongCount: 0, srsStage: null, dueAt: null, introducedAt: null, lastReviewed: null, ...props });

test('dayStart/addDays: 23:59 答錯與隔天 00:01 差一天', () => {
    const late = new Date(2026, 11, 23, 23, 59).getTime();
    const w = { wrongCount: 1, srsStage: null };
    S.srsOnWrong(w, late);
    assert.equal(w.dueAt, D(1));
    assert.equal(S.isDue(w, new Date(2026, 11, 24, 0, 1).getTime()), true);
    assert.equal(S.isDue(w, late), false);
});

test('srsOnCorrect: 一般字 +1 格', () => {
    const w = { wrongCount: 2, srsStage: 1 };
    S.srsOnCorrect(w, NOW);
    assert.deepEqual([w.srsStage, w.dueAt], [2, D(7)]);
});

test('srsOnCorrect: 沒錯過的字 +2 格', () => {
    const w = { wrongCount: 0, srsStage: 0 };
    S.srsOnCorrect(w, NOW);
    assert.deepEqual([w.srsStage, w.dueAt], [2, D(7)]);
});

test('srsOnCorrect: 上限第 5 格，之後每 60 天', () => {
    const w = { wrongCount: 0, srsStage: 4 };
    S.srsOnCorrect(w, NOW);
    assert.deepEqual([w.srsStage, w.dueAt], [5, D(60)]);
    S.srsOnCorrect(w, NOW);
    assert.equal(w.srsStage, 5);
});

test('srsIntroduce 記下學會日', () => {
    const w = { srsStage: null };
    S.srsIntroduce(w, NOW);
    assert.deepEqual([w.srsStage, w.dueAt, w.introducedAt], [0, D(1), TODAY]);
});

test('srsQuestionType 依格數', () => {
    assert.equal(S.srsQuestionType({ srsStage: 3 }, true), 'zh2en');
    assert.deepEqual([0, 1, 2, 3, 4, 5].map(s => S.srsQuestionType({ srsStage: s }, false)),
        ['zh2en', 'zh2en', 'cloze', 'cloze', 'spelling', 'spelling']);
});

test('buildTodayTask: 逾期先排、新字依 Level 再 index', () => {
    const db = [mk('a', { srsStage: 1, dueAt: D(0) }), mk('b', { srsStage: 0, dueAt: D(-3) }),
        mk('c', { srsStage: 2, dueAt: D(2) }), mk('n2', { level: 2, index: 1 }), mk('n1', { level: 1, index: 9 })];
    const t = S.buildTodayTask(db, NOW, 10);
    assert.deepEqual(t.reviews.map(w => w.word), ['b', 'a']);
    assert.deepEqual([t.dueCount, t.overdueCount], [2, 1]);
    assert.deepEqual(t.newWords.map(w => w.word), ['n1', 'n2']);
});

test('buildTodayTask: 今天已學的新字扣掉額度、已答完的不再出現', () => {
    const db = [mk('x', { srsStage: 0, dueAt: D(1), introducedAt: TODAY, lastReviewed: NOW }),
        mk('y', { srsStage: 2, dueAt: D(7), lastReviewed: NOW }), ...Array.from({ length: 5 }, (_, i) => mk('n' + i))];
    const t = S.buildTodayTask(db, NOW, 3);
    assert.equal(t.learnedToday, 1);
    assert.equal(t.newWords.length, 2);
    assert.equal(t.reviews.length, 0);
    assert.equal(t.doneToday, 2);
    assert.equal(t.tomorrowCount, 1);
});

test('buildTodayTask: 指定 Level 先出那一級，學完接下一級，最後才回頭；複習不受影響', () => {
    const db = [mk('r1', { level: 1, srsStage: 0, dueAt: D(0) }), mk('a1', { level: 1 }),
        mk('c1', { level: 3 }), mk('c2', { level: 3 }), mk('d1', { level: 4 }), mk('b1', { level: 2 })];
    const t = S.buildTodayTask(db, NOW, 10, 3);
    assert.deepEqual(t.reviews.map(w => w.word), ['r1']);
    assert.deepEqual(t.newWords.map(w => w.word), ['c1', 'c2', 'd1', 'a1', 'b1']);
    assert.equal(t.startLevelDone, false);
    db.filter(w => w.level === 3).forEach(w => S.srsIntroduce(w, NOW));
    const t2 = S.buildTodayTask(db, NOW, 3, 3);
    assert.deepEqual([t2.newWords.map(w => w.word), t2.startLevelDone], [['d1'], true]);
});

test('buildTodayTask: 複習超過 50 題不給新字', () => {
    const db = [...Array.from({ length: 51 }, (_, i) => mk('r' + i, { srsStage: 0, dueAt: D(0) })), mk('n')];
    const t = S.buildTodayTask(db, NOW, 10);
    assert.deepEqual([t.newWords.length, t.newBlockedByHeavy], [0, true]);
});

test('migrateSchedule: 每天到期 ≤ 30、弱點今天、陌生維持新字、結果與順序無關', () => {
    const mkOld = (word, mastery, attempts = 3) => ({ word, mastery, attempts, wrongCount: 0, lastReviewed: 1 });
    const db = [...Array.from({ length: 600 }, (_, i) => mkOld('m' + i, 'mastered')),
        ...Array.from({ length: 10 }, (_, i) => mkOld('l' + i, 'learning')),
        ...Array.from({ length: 5 }, (_, i) => mkOld('w' + i, 'weak')), mkOld('new1', 'new', 0)];
    assert.equal(S.migrateSchedule(db, NOW), 616);
    const byDay = {};
    db.filter(w => w.mastery !== 'weak' && w.dueAt != null).forEach(w => { byDay[w.dueAt] = (byDay[w.dueAt] || 0) + 1; });
    assert.ok(Object.values(byDay).every(n => n <= 30));
    assert.ok(db.filter(w => w.mastery === 'weak').every(w => w.srsStage === 0 && w.dueAt === TODAY));
    assert.ok(db.filter(w => w.mastery === 'learning').every(w => w.srsStage === 1 && w.dueAt >= TODAY && w.dueAt <= D(2)));
    assert.ok(db.filter(w => w.mastery === 'mastered').every(w => w.srsStage === 2 && w.dueAt >= D(1)));
    assert.ok(db.every(w => w.lastReviewed === 1));
    const n = db.find(w => w.word === 'new1');
    assert.deepEqual([n.srsStage, n.dueAt], [null, null]);
    assert.equal(S.migrateSchedule(db, NOW), 0);
    const rev = db.map(w => ({ ...w, srsStage: undefined })).reverse();
    S.migrateSchedule(rev, NOW);
    assert.equal(rev.find(w => w.word === 'm123').dueAt, db.find(w => w.word === 'm123').dueAt);
});

test('srsAdoptCloudSchedule: 時間相同且雲端有排程 → 採用雲端，只有不同時才回報變更', () => {
    const w = { lastReviewed: 5, srsStage: 2, dueAt: D(3), introducedAt: null };
    const c = { lastReviewed: 5, srsStage: 2, dueAt: D(4), introducedAt: null };
    assert.equal(S.srsAdoptCloudSchedule(w, c), true);
    assert.equal(w.dueAt, D(4));
    assert.equal(S.srsAdoptCloudSchedule(w, c), false);
});

test('srsAdoptCloudSchedule: 雲端沒排程或時間不同 → 不動', () => {
    const w = { lastReviewed: 5, srsStage: 2, dueAt: D(3), introducedAt: null };
    assert.equal(S.srsAdoptCloudSchedule(w, { lastReviewed: 5, srsStage: null }), false);
    assert.equal(S.srsAdoptCloudSchedule(w, { lastReviewed: 4, srsStage: 1, dueAt: D(1) }), false);
    assert.equal(S.srsAdoptCloudSchedule(w, null), false);
    assert.equal(w.dueAt, D(3));
});

test('srsCloudLacksSchedule: 本機有排程、雲端沒有 → 要上傳', () => {
    assert.equal(S.srsCloudLacksSchedule({ srsStage: 2 }, null), true);
    assert.equal(S.srsCloudLacksSchedule({ srsStage: 2 }, { srsStage: null }), true);
    assert.equal(S.srsCloudLacksSchedule({ srsStage: 2 }, { srsStage: 2 }), false);
    assert.equal(S.srsCloudLacksSchedule({ srsStage: null }, null), false);
});

test('srsClearIfCloudLacks: 雲端較新但沒有排程（舊版寫的）→ 清掉本機排程，重新轉換時依雲端熟悉度排', () => {
    const w = { word: 'abc', mastery: 'mastered', attempts: 5, srsStage: null, dueAt: null, lastReviewed: 9 };
    assert.equal(S.srsClearIfCloudLacks(w, { srsStage: null }), true);
    assert.equal(w.srsStage, undefined);
    S.migrateSchedule([w], NOW);
    assert.equal(w.srsStage, 2);
    const v = { srsStage: 1, dueAt: D(2) };
    assert.equal(S.srsClearIfCloudLacks(v, { srsStage: 3, dueAt: D(5) }), false);
    assert.equal(v.srsStage, 1);
});

test('buildTodayTask: 不在排程裡的字（自由練習）不算進今日已完成', () => {
    const db = [mk('free', { lastReviewed: NOW }), mk('done', { srsStage: 2, dueAt: D(7), lastReviewed: NOW })];
    assert.equal(S.buildTodayTask(db, NOW, 0).doneToday, 1);
});
