// 記憶曲線（間隔重複）排程：每個字依 1→3→7→14→30→60 天的階梯回來複習。
// 瀏覽器載入後是全域函式；Node 測試用 module.exports（node --test srs.test.js）。
const SRS_INTERVALS = [1, 3, 7, 14, 30, 60];
const SRS_HEAVY_REVIEW = 50;     // 到期複習超過這個數，當天不給新字
const SRS_MIGRATE_PER_DAY = 30;  // 轉換舊進度時，每天最多到期幾個舊字

function dayStart(ts) {
    const d = new Date(ts);
    d.setHours(0, 0, 0, 0);
    return d.getTime();
}

function addDays(day, n) {
    const d = new Date(day);
    d.setDate(d.getDate() + n); // 用日曆加天數，遇到日光節約時間也停在 00:00
    return d.getTime();
}

function isDue(w, now) {
    return w.dueAt != null && w.dueAt <= dayStart(now);
}

function srsOnCorrect(w, now) {
    const step = w.wrongCount === 0 ? 2 : 1; // 從沒答錯過的簡單字跳兩格
    w.srsStage = Math.min((w.srsStage || 0) + step, SRS_INTERVALS.length - 1);
    w.dueAt = addDays(dayStart(now), SRS_INTERVALS[w.srsStage]);
}

function srsOnWrong(w, now) {
    w.srsStage = 0;
    w.dueAt = addDays(dayStart(now), 1);
}

function srsIntroduce(w, now) {
    srsOnWrong(w, now); // 新字學會：第 0 格、明天到期
    w.introducedAt = dayStart(now);
}

function srsQuestionType(w, isNewTest) {
    if (isNewTest || w.srsStage <= 1) return 'zh2en';
    return w.srsStage <= 3 ? 'cloze' : 'spelling';
}

// startLevel：新字從這一級開始，學完往上接，最高級也學完才回頭出較低的級；複習不受影響
function buildTodayTask(db, now, newPerDay, startLevel = 1) {
    const today = dayStart(now);
    const tomorrow = addDays(today, 1);
    const reviews = db.filter(w => isDue(w, now)).sort((a, b) => a.dueAt - b.dueAt);
    const learnedToday = db.filter(w => w.introducedAt === today).length;
    const newBlockedByHeavy = reviews.length > SRS_HEAVY_REVIEW;
    const quota = newBlockedByHeavy ? 0 : Math.max(0, newPerDay - learnedToday);
    const unseen = db.filter(w => w.srsStage == null);
    const before = w => (w.level < startLevel ? 1 : 0);
    const newWords = unseen
        .sort((a, b) => before(a) - before(b) || a.level - b.level || a.index - b.index)
        .slice(0, quota);
    return {
        reviews,
        newWords,
        startLevelDone: !unseen.some(w => w.level === startLevel),
        dueCount: reviews.length,
        overdueCount: reviews.filter(w => w.dueAt < today).length,
        newBlockedByHeavy,
        learnedToday,
        doneToday: db.filter(w => w.srsStage != null && w.lastReviewed >= today && !isDue(w, now)).length,
        tomorrowCount: db.filter(w => w.dueAt != null && w.dueAt <= tomorrow).length
    };
}

function hashWord(s) { // FNV-1a：讓轉換結果只跟單字有關，兩台裝置算出一樣的順序
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
    return h >>> 0;
}

function migrateSchedule(db, now) {
    const today = dayStart(now);
    const todo = db.filter(w => w.srsStage === undefined);
    const byHash = (a, b) => hashWord(a.word) - hashWord(b.word) || (a.word < b.word ? -1 : 1);
    const set = (w, stage, offset) => { w.srsStage = stage; w.dueAt = addDays(today, offset); };
    const L = [], M = [];
    todo.forEach(w => {
        w.introducedAt = null;
        if (w.mastery === 'weak') set(w, 0, 0);
        else if (w.mastery === 'mastered') M.push(w);
        else if (w.mastery === 'learning' || (w.mastery === 'new' && w.attempts > 0)) L.push(w);
        else { w.srsStage = null; w.dueAt = null; }
    });
    L.sort(byHash); M.sort(byHash);
    // 學習中：至少分在 3 天（今天起），每天 ≤ 30
    const perL = Math.min(SRS_MIGRATE_PER_DAY, Math.ceil(L.length / 3)) || 1;
    L.forEach((w, i) => set(w, 1, Math.floor(i / perL)));
    // 已熟悉：接在學習中後面（最早明天），至少分在 7 天，每天 ≤ 30
    const startM = L.length ? Math.floor((L.length - 1) / perL) + 1 : 1;
    const perM = Math.min(SRS_MIGRATE_PER_DAY, Math.ceil(M.length / 7)) || 1;
    M.forEach((w, i) => set(w, 2, Math.max(1, startM) + Math.floor(i / perM)));
    return todo.length;
}

// 雲端同步：兩邊最後練習時間相同（例如兩台各自轉換舊進度）時，採用雲端已經有的排程，
// 讓先上傳的那台說了算；兩台的「今天」可能差一天，各算各的日期會不一致。回傳是否有變更。
function srsAdoptCloudSchedule(w, c) {
    if (!c || c.srsStage == null || (c.lastReviewed || 0) !== (w.lastReviewed || 0)) return false;
    const keys = ['srsStage', 'dueAt', 'introducedAt'];
    if (keys.every(k => (w[k] ?? null) === (c[k] ?? null))) return false;
    keys.forEach(k => { w[k] = c[k] ?? null; });
    return true;
}

// 採用了較新的雲端紀錄、但它沒有排程（舊版 App 寫的）：清掉本機排程，之後 migrateSchedule
// 會依雲端的熟悉度重新排，免得已熟悉的字被當成新字。回傳是否有清。
function srsClearIfCloudLacks(w, c) {
    if (c.srsStage != null) return false;
    w.srsStage = undefined;
    w.dueAt = null;
    return true;
}

function srsCloudLacksSchedule(w, c) {
    return w.srsStage != null && (!c || c.srsStage == null);
}

if (typeof module !== 'undefined') {
    module.exports = { SRS_INTERVALS, SRS_HEAVY_REVIEW, SRS_MIGRATE_PER_DAY, dayStart, addDays, isDue, srsOnCorrect, srsOnWrong, srsIntroduce, srsQuestionType, buildTodayTask, migrateSchedule, srsAdoptCloudSchedule, srsCloudLacksSchedule, srsClearIfCloudLacks };
}
