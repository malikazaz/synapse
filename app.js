/* Synapse Web
   Vanilla JS single-page app that mirrors the core behaviour of your Tkinter app.

   Format expected per question block (blank line between questions):

   Question 1 text...
   A) option
   B) option
   C) option
   D) option
   E) option
   Answer: D
*/

import { parseQuestions as parseQuizText, replay } from './shared/quiz.js';
import { connected } from './connected.js';
import './shell.js';
import {openReferenceValues,showQuestionImages} from './quiz-aids.js';

(() => {
  'use strict';

  // ---- Themes (matches your Python dict) ----
  const THEMES = {
    "Default Dark": {"BG_COLOR":"#101c2b","TEXT_COLOR":"#e8eef5","FRAME_COLOR":"#192a3e","CORRECT_COLOR":"#27ae60","WRONG_COLOR":"#c0392b","NEUTRAL_COLOR":"#718096","BUTTON_COLOR":"#66d4c4","BUTTON_TEXT_COLOR":"#0c2226"},
    "UCAT Light": {"BG_COLOR":"#f0f0f0","TEXT_COLOR":"#000000","FRAME_COLOR":"#ffffff","CORRECT_COLOR":"#27ae60","WRONG_COLOR":"#e74c3c","NEUTRAL_COLOR":"#bdc3c7","BUTTON_COLOR":"#176394","BUTTON_TEXT_COLOR":"#ffffff"},
    "Classic Blue": {"BG_COLOR":"#aed6f1","TEXT_COLOR":"#17202a","FRAME_COLOR":"#d6eaf8","CORRECT_COLOR":"#229954","WRONG_COLOR":"#cb4335","NEUTRAL_COLOR":"#85929e","BUTTON_COLOR":"#2980b9","BUTTON_TEXT_COLOR":"#ffffff"},
    "High Contrast": {"BG_COLOR":"#000000","TEXT_COLOR":"#ffffff","FRAME_COLOR":"#222222","CORRECT_COLOR":"#00ff00","WRONG_COLOR":"#ff0000","NEUTRAL_COLOR":"#888888","BUTTON_COLOR":"#444444","BUTTON_TEXT_COLOR":"#ffffff"},
    "Forest": {"BG_COLOR":"#2d4a2e","TEXT_COLOR":"#f0f0f0","FRAME_COLOR":"#3d5c3d","CORRECT_COLOR":"#5a9367","WRONG_COLOR":"#c7524a","NEUTRAL_COLOR":"#8d8d8d","BUTTON_COLOR":"#4a7c59","BUTTON_TEXT_COLOR":"#ffffff"},
    "Crimson Night": {"BG_COLOR":"#2C001E","TEXT_COLOR":"#F0E6EF","FRAME_COLOR":"#4C0033","CORRECT_COLOR":"#79D70F","WRONG_COLOR":"#FF005C","NEUTRAL_COLOR":"#8E05C2","BUTTON_COLOR":"#AE00FB","BUTTON_TEXT_COLOR":"#ffffff"}
  };

  const SERIAL = "SN-AZAZ-MALIK-2024-07-04-UNIQUE-001";
  const SECRET = ['s','h','o','w','i','d'];

  // ---- State ----
  const state = {
    screen: 'input', // 'input' | 'quiz' | 'results'
    isRandomOrder: false,
    themeName: 'Default Dark',
    fontSize: 18,

    questions: [],
    originalQuestionsBackup: [],
    currentIndex: 0,
    score: 0,
    answerRecords: [],

    navCollapsed: matchMedia('(max-width: 720px)').matches,

    keyBuf: [],
    pendingFocus: null
  };

  // ---- DOM ----
  const app = document.getElementById('app');
  const themeSelect = document.getElementById('themeSelect');
  const fontSize = document.getElementById('fontSize');
  const randomToggle = document.getElementById('randomToggle');
  const randomToggleLabel = document.getElementById('randomToggleLabel');

  const modal = document.getElementById('modal');
  const modalTitle = document.getElementById('modalTitle');
  const modalText = document.getElementById('modalText');
  const copyModalBtn = document.getElementById('copyModalBtn');

  // ---- Helpers ----
  const clamp = (n, min, max) => Math.max(min, Math.min(max, n));

  function setCSSVars(theme) {
    document.documentElement.style.setProperty('--bg', theme.BG_COLOR);
    document.documentElement.style.setProperty('--text', theme.TEXT_COLOR);
    document.documentElement.style.setProperty('--frame', theme.FRAME_COLOR);
    document.documentElement.style.setProperty('--correct', theme.CORRECT_COLOR);
    document.documentElement.style.setProperty('--wrong', theme.WRONG_COLOR);
    document.documentElement.style.setProperty('--neutral', theme.NEUTRAL_COLOR);
    document.documentElement.style.setProperty('--btn', theme.BUTTON_COLOR);
    document.documentElement.style.setProperty('--btnText', theme.BUTTON_TEXT_COLOR);
    document.documentElement.style.setProperty('--fs', `${state.fontSize}px`);
    // match theme-color meta for nicer mobile status bar colour
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', theme.BG_COLOR);
  }

  function savePrefs() {
    localStorage.setItem('synapse:prefs', JSON.stringify({
      themeName: state.themeName,
      fontSize: state.fontSize,
      isRandomOrder: state.isRandomOrder
    }));
  }
  function loadPrefs() {
    try {
      const raw = localStorage.getItem('synapse:prefs');
      if (!raw) return;
      const p = JSON.parse(raw);
      if (p.themeName && THEMES[p.themeName]) state.themeName = p.themeName;
      if (typeof p.fontSize === 'number') state.fontSize = clamp(p.fontSize, 10, 30);
      if (typeof p.isRandomOrder === 'boolean') state.isRandomOrder = p.isRandomOrder;
    } catch { /* ignore */ }
  }

  function shuffleInPlace(arr) {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
  }

  function parseQuestions(rawText) {
    return parseQuizText(rawText).map(q => ({ ...q, id: crypto.randomUUID() }));
  }

  function resetQuizState() {
    state.questions = [];
    state.originalQuestionsBackup = [];
    state.currentIndex = 0;
    state.score = 0;
    state.answerRecords = [];
    state.navCollapsed = false;
  }

  function goHome() {
    if (answerSaving) return;
    resetQuizState();
    state.originalQuestionsBackup = [];
    state.screen = 'input';
    render();
  }

  async function startQuizWithQuestions(parsedQuestions) {
    if (!parsedQuestions || !parsedQuestions.length) return;
    state.originalQuestionsBackup = parsedQuestions.slice();
    connected.selectedPack = null;
    await retakeQuiz();
  }

  async function retakeQuiz() {
    if (!state.originalQuestionsBackup.length) {
      alert('No quiz loaded to retake.');
      return;
    }
    state.questions = state.originalQuestionsBackup.slice();
    if (state.isRandomOrder) shuffleInPlace(state.questions);

    state.score = 0;
    state.currentIndex = 0;
    // Phones get the question list out of the way by default; the toggle still reveals it.
    state.navCollapsed = window.matchMedia('(max-width: 720px)').matches;
    state.answerRecords = state.questions.map(() => ({
      attempts: 0,
      first_try_correct: false,
      final_selection: null,
      is_locked: false,
      selection_history: []
    }));

    await connected.begin(state.questions);
    state.screen = 'quiz';
    render();
  }

  function getSkippedQuestions() {
    const skipped = [];
    for (let i = 0; i < state.answerRecords.length; i++) {
      if (state.answerRecords[i].final_selection === null) {
        skipped.push(String(state.questions[i].original_q_number));
      }
    }
    return skipped;
  }

  function buildSummaryText(forDisplay) {
    const stopped=['ended','discarded'].includes(connected.active?.status);
    const answered=state.answerRecords.filter(r=>r.final_selection!==null).length;
    const total = stopped?answered:state.questions.length;
    if (!state.questions.length) return 'No questions were loaded.';

    const correct = state.score;
    const pct = total?(correct / total) * 100:0;

    const wrongIds = [];
    for (let i = 0; i < state.answerRecords.length; i++) {
      const r = state.answerRecords[i];
      if (!r.first_try_correct && r.final_selection !== null) {
        wrongIds.push(String(state.questions[i].original_q_number));
      }
    }

    const idLabel = state.isRandomOrder ? 'Original IDs' : 'IDs';

    if (forDisplay) {
      return `Your total score: ${correct}/${total} (${pct.toFixed(2)}%)\n` +
             `Questions wrong on first attempt: ${wrongIds.length ? wrongIds.join(', ') : 'None'}`;
    }

    return [
      '[ SUMMARY ]',
      `- Score: ${correct}/${total} (${pct.toFixed(2)}%)`,
      `- Questions answered: ${answered}/${state.questions.length}`,
      `- Correct (1st attempt): ${correct}`,
      `- Incorrect (1st attempt): ${wrongIds.length}`,
      `- Questions wrong (${idLabel}): ${wrongIds.length ? wrongIds.join(', ') : 'None'}`
    ].join('\n');
  }

  function buildDetailedReportText() {
    const headerLines = [
      '--- HOW TO READ THIS REPORT ---',
      "This report summarizes the student's quiz performance.",
      '',
      '- [ SUMMARY ]: An overview of the student\'s score and performance.',
      '- [ DETAILED ANALYSIS ]: A breakdown of each question the student answered.',
      '- Status: Indicates if the student answered correctly on their first attempt.',
      '- Answer Path: Shows all the options the student selected for a question, in order.',
      '- Correct Answer: The correct option for the question.'
    ];
    if (state.isRandomOrder) headerLines.push('- Question Text: The full text of the question for reference.');

    const summaryText = (['ended','discarded'].includes(connected.active?.status)?`Session status: ${connected.active.status}. Incomplete/discarded practice; no competency credit.\n\n`:'')+buildSummaryText(false);

    const analysisLines = ['---', '[ DETAILED ANALYSIS ]', ''];

    const sortedOriginal = state.originalQuestionsBackup
      .map((q, idx) => ({ q, idx }))
      .sort((a, b) => a.q.original_q_number - b.q.original_q_number);

    for (const item of sortedOriginal) {
      const qData = item.q;
      const sessionIndex = state.questions.findIndex(q => q.original_q_number === qData.original_q_number);
      if (sessionIndex === -1) continue;

      const record = state.answerRecords[sessionIndex];
      const status = !record.selection_history.length?'NOT ANSWERED':record.first_try_correct ? 'CORRECT on first attempt' : 'INCORRECT on first attempt';
      const historyStr = record.selection_history.length ? record.selection_history.join(' -> ') : 'Not Answered';
      const qIdentifier = state.isRandomOrder
        ? `[ Original Question ID: ${qData.original_q_number} ]`
        : `[ Question ${qData.original_q_number} ]`;

      analysisLines.push(qIdentifier);
      analysisLines.push(`- Status: ${status}`);
      if (state.isRandomOrder) {
        analysisLines.push(`- Question Text: "${qData.question.replace(/\n/g,' ')}"`);
      }
      analysisLines.push(`- Answer Path: ${historyStr}`);
      analysisLines.push(`- Correct Answer: ${qData.answer}`);
      analysisLines.push('');
    }

    return headerLines.join('\n') +
      '\n\n--- QUIZ REPORT ---\n\n' +
      summaryText + '\n\n' +
      analysisLines.join('\n') +
      '--- END OF REPORT ---';
  }

  function copyToClipboard(text) {
    return navigator.clipboard.writeText(text);
  }

  function setScreenInput() {
    if (answerSaving) return;
    state.screen = 'input';
    resetQuizState();
    render();
  }

  let answerSaving = false;
  async function checkAnswer(selectedKey) {
    if (answerSaving) return;
    const record = state.answerRecords[state.currentIndex];
    if (record.is_locked) return;

    answerSaving = true;
    try {
      await saveObservation();
      await connected.answer(state.questions[state.currentIndex].id, selectedKey, state.currentIndex);
    } catch (e) {
      connected.notify(`Answer not saved: ${e.message}`, true);
      return;
    } finally { answerSaving = false; }

    record.selection_history.push(selectedKey);
    record.final_selection = selectedKey;

    const correct = state.questions[state.currentIndex].answer;
    const isCorrect = (selectedKey === correct);

    if (record.selection_history.length === 1 && isCorrect) {
      record.first_try_correct = true;
      state.score += 1;
    }
    if (isCorrect) record.is_locked = true;

    // After the re-render, put keyboard focus somewhere sensible: on the Next
    // button once the answer locks, otherwise back on the option just tried.
    state.pendingFocus = isCorrect ? { type: 'next' } : { type: 'option', key: selectedKey };

    render();
  }

  function prevQuestion() {
    if (answerSaving) return;
    if (state.currentIndex > 0) {
      state.currentIndex -= 1;
      connected.position(state.currentIndex).catch(e => connected.notify(e.message, true));
      render();
      focusQuestion();
    }
  }

  async function nextQuestion() {
    if (answerSaving) return;
    if (state.currentIndex < state.questions.length - 1) {
      state.currentIndex += 1;
      await connected.position(state.currentIndex);
      render();
      focusQuestion();
      return;
    }

    // last question
    const skipped = getSkippedQuestions();
    if (skipped.length) return; // locked by UI
    await connected.finish();
    state.screen = 'results';
    render();
  }

  function jumpToQuestion(index) {
    if (answerSaving) return;
    state.currentIndex = index;
    if(matchMedia('(max-width: 720px)').matches)state.navCollapsed=true;
    connected.position(index).catch(e => connected.notify(e.message, true));
    render();
    focusQuestion();
  }

  function focusQuestion(){
    if(matchMedia('(max-width: 720px)').matches){
      const question=app.querySelector('.question');
      question?.focus({preventScroll:true});
      const scroll=app.querySelector('.quiz-scroll');if(scroll)scroll.scrollTop=0;
    }
  }

  function openModal(title, text) {
    modalTitle.textContent = title;
    modalText.value = text;
    modal.showModal();
  }

  // ---- Render ----
  function render() {
    document.body.dataset.quizScreen = state.screen;
    setCSSVars(THEMES[state.themeName]);

    // Sync controls
    themeSelect.value = state.themeName;
    fontSize.value = String(state.fontSize);
    randomToggle.checked = state.isRandomOrder;
    randomToggleLabel.textContent = state.isRandomOrder ? 'Random' : 'Original';

    // Random/Original is only relevant before a quiz starts
    const randomWrap = randomToggle.closest('.toggle');
    if (randomWrap) randomWrap.style.display = (state.screen === 'input') ? '' : 'none';

    if (state.screen === 'input') return renderInput();
    if (state.screen === 'quiz') return renderQuiz();
    pauseObservation();
    return renderResults();
  }

  function renderInput() {
    app.innerHTML = `
      <section class="card padded input-card">
        <div class="h1">Load your quiz</div>
        <div class="help">Paste your multiple-choice questions (or upload a <span class="muted">.txt</span>). Each question needs 5 options <b>A–E</b> and an <span class="muted">Answer:</span> line, with a blank line between questions.</div>

        <hr class="sep" />

        <div class="input-grid">
          <div class="input-main">
            <textarea id="paste" class="big" placeholder="Paste your questions here..." aria-label="Quiz questions"></textarea>
            <div class="row input-actions">
              <button id="loadBtn" class="btn">Start quiz →</button>
              <button id="demoBtn" class="btn secondary">Load demo</button>
              <span class="file-wrap"><input id="file" type="file" accept=".txt,text/plain" aria-label="Upload a .txt file" /></span>
            </div>
          </div>

          <aside class="input-aside">
            <div class="aside-title">Expected format</div>
            <pre class="format-example">Which planet is the "Red Planet"?
A) Venus
B) Mars
C) Jupiter
D) Mercury
E) Saturn
Answer: B</pre>
            <details><summary>Add images to a question</summary><p>Put one <code>Image:</code> line in the question block for each figure (up to four). Try <code>Image: chest-pa</code>, <code>Image: ecg-twelve</code> or <code>Image: ptb-xl-00017</code>. All three are available offline.</p><p>For a linked image, put a JSON object after <code>Image:</code> with <code>url</code> (direct image), <code>alt</code> (neutral description), <code>sourceUrl</code>, <code>credit</code>, <code>license</code> and <code>licenseUrl</code>. Use HTTPS links. Linked images require connectivity.</p><button type="button" class="btn secondary small" id="imagingDemo">Load imaging demo</button></details>
            <div class="help muted">Install as an app on iPhone/iPad: Share → <b>Add to Home Screen</b>. ${connected.localOnly?'Your questions and answers stay in this browser. Export a backup before clearing browser data or moving to another device.':'Pasted and uploaded quizzes stay on this device unless you save them to your account. Downloaded packs work offline.'}</div>
          </aside>
        </div>
      </section>
    `;

    const paste = document.getElementById('paste');
    const file = document.getElementById('file');
    const loadBtn = document.getElementById('loadBtn');
    const demoBtn = document.getElementById('demoBtn');

    loadBtn.addEventListener('click', async () => {
      try {
        let raw = paste.value || '';
        if (!raw.trim() && file.files?.[0]) {
          raw = await file.files[0].text();
        }
        if (!raw.trim()) {
          alert('Please paste quiz content (or select a file).');
          return;
        }
        const parsed = parseQuestions(raw);
        await startQuizWithQuestions(parsed);
      } catch (e) {
        alert(String(e?.message || e));
      }
    });

    document.getElementById('imagingDemo').onclick=()=>{
      paste.value=['On this frontal radiograph, which chamber forms most of the left cardiac border?', 'Image: chest-pa', 'A) Right atrium','B) Left atrium','C) Right ventricle','D) Left ventricle','E) Right ventricular outflow tract','Answer: D','','On this ECG recorded at 25 mm/s, which approximate ventricular rate best fits the lead II rhythm strip?', 'Image: ecg-twelve','A) 25 beats/min','B) 45 beats/min','C) 75 beats/min','D) 100 beats/min','E) 150 beats/min','Answer: B'].join('\n');
      paste.focus();
    };
    demoBtn.addEventListener('click', () => {
      paste.value = [
        'Which planet is known as the "Red Planet"?',
        'A) Venus',
        'B) Mars',
        'C) Jupiter',
        'D) Mercury',
        'E) Saturn',
        'Answer: B',
        '',
        'In the periodic table, which element has the chemical symbol "O"?',
        'A) Gold',
        'B) Osmium',
        'C) Oxygen',
        'D) Zinc',
        'E) Iron',
        'Answer: C',
      ].join('\n');
      paste.focus();
    });
  }

  const revealedQuestions = new Set();
  let observation=null,observationKey=null,observedQuestion=null,lastTick=0,recalling=false;
  function accrue(){if(!observation||!lastTick)return;const delta=Math.max(0,Math.round(performance.now()-lastTick));observation.activeMs=Math.min(86400000,observation.activeMs+delta);if(recalling)observation.recallMs=Math.min(observation.activeMs,observation.recallMs+delta);lastTick=performance.now();}
  async function saveObservation(){if(!observation||!connected.observe)return;accrue();await connected.observe(observedQuestion,{...observation},observationKey?.split(':')[0]);}
  function observeQuestion(q,hideOptions,locked){
    if(!connected.observe)return;
    const key=`${connected.active?.id}:${q.id}`;
    if(key!==observationKey){void saveObservation().catch(e=>connected.notify(e.message,true));const previous=connected.active?.observations?.[q.id]??connected.active?.events.filter(e=>e.questionId===q.id).at(-1)?.measurement;observation={activeMs:0,recallMs:0,...previous,visits:Math.min(10000,(previous?.visits??0)+1)};observationKey=key;observedQuestion=q.id;}
    accrue();recalling=hideOptions;lastTick=!locked&&!document.hidden&&document.hasFocus()?performance.now():0;
  }
  function pauseObservation(){void saveObservation().catch(e=>connected.notify(e.message,true));lastTick=0;}
  function resumeObservation(){if(state.screen==='quiz'&&!app.hidden&&!state.answerRecords[state.currentIndex]?.is_locked){lastTick=performance.now();}}
  if(!connected.localOnly){
    setInterval(()=>{if(lastTick)void saveObservation().catch(e=>connected.notify(e.message,true));},5000);
    document.addEventListener('visibilitychange',()=>document.hidden?pauseObservation():resumeObservation());
    window.addEventListener('blur',pauseObservation);window.addEventListener('focus',resumeObservation);
    document.addEventListener('synapse:leave-quiz',pauseObservation);
  }
  function renderQuiz() {
    const previousScroll=app.querySelector('.quiz-scroll');
    const scrollTop=previousScroll?.dataset.questionId===state.questions[state.currentIndex].id?previousScroll.scrollTop:0;
    const total = state.questions.length;
    const q = state.questions[state.currentIndex];
    const record = state.answerRecords[state.currentIndex];

    const revealId = `${connected.active?.id ?? 'local'}:${q.id}`;
    const recallFirst = ['foundation','focused'].includes(q.learningStage) && connected.studySettings?.recallFirst !== false;
    const hideOptions = recallFirst && !record.selection_history.length && !revealedQuestions.has(revealId);
    const stageLabel = {foundation:'Foundations',focused:'Focused topic',clinical:'Clinical application'}[q.learningStage];
    observeQuestion(q,hideOptions,record.is_locked);
    const qNumDisplay = state.currentIndex + 1;
    let progressText = `Question ${qNumDisplay} / ${total}`;
    if (state.isRandomOrder) progressText += ` · Original Q.${q.original_q_number}`;

    const answeredCount = state.answerRecords.filter(r => r.final_selection !== null).length;
    const pctDone = total ? Math.round((answeredCount / total) * 100) : 0;

    const sortedOptions = Object.entries(q.options).sort(([a],[b]) => a.localeCompare(b));

    const isLast = state.currentIndex === total - 1;
    const skipped = isLast ? getSkippedQuestions() : [];
    const finishDisabled = isLast && skipped.length;

    const navButtons = state.questions.map((qq, idx) => {
      const r = state.answerRecords[idx];
      let cls = 'navbtn';
      if (r.first_try_correct) cls += ' correct';
      else if (r.final_selection !== null) cls += ' wrong';
      if (idx === state.currentIndex) cls += ' current';
      return `<button class="${cls}" data-idx="${idx}" title="Question ${qq.original_q_number}" aria-label="Go to question ${qq.original_q_number}">${qq.original_q_number}</button>`;
    }).join('');

    const optsHtml = sortedOptions.map(([key, val]) => {
      let cls = 'opt';
      if (record.is_locked) cls += (key === q.answer) ? ' correct' : ' answered';
      else if (key === record.final_selection) cls += ' wrong';
      return `<button class="${cls}" data-key="${key}"><span class="opt-key">${key}</span><span class="opt-text">${escapeHtml(val)}</span></button>`;
    }).join('');

    app.innerHTML = `
      <section class="grid quiz ${state.navCollapsed ? 'nav-collapsed' : ''}">
        <aside id="questionNavigator" class="card navigator ${state.navCollapsed ? 'collapsed' : ''}" aria-label="Question navigator">${navButtons}</aside>

        <section class="card padded quizmain">
          <div class="qpane">
            <div class="quiz-top">
            <div class="progress-wrap" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pctDone}" aria-label="Quiz progress">
              <div class="progress-track"><div class="progress-fill" style="width:${pctDone}%"></div></div>
              <div class="progress-meta">${answeredCount} / ${total} answered</div>
            </div>

            <div class="quizHeader">
              <div class="row" style="align-items:center">
                <div class="badge" id="progress">${escapeHtml(progressText)}</div>
                <div class="badge score" id="score">Score ${state.score}</div>
              </div>
              <div class="row" style="align-items:center">
                <button type="button" id="referenceBtn" class="btn secondary small" aria-haspopup="dialog" aria-label="Reference values"><span class="wide">Reference values</span><span class="compact">Ranges</span></button>
                <button id="toggleNavBtn" aria-label="Question list" class="btn secondary small" aria-expanded="${!state.navCollapsed}" aria-controls="questionNavigator"><span class="list-label">${state.navCollapsed ? 'Question list' : 'Hide list'}</span><span class="list-icon" aria-hidden="true"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01"/></svg></span></button>
                <button id="quizToolsBtn" class="btn ghost small" aria-label="Quiz settings and save status" aria-haspopup="dialog">•••</button>
                <button id="homeBtn" class="btn secondary small" title="Your answers remain saved on this device">${connected.localOnly?'New quiz':'Exit quiz'}</button>
              </div>
            </div>

            </div>
            <div class="quiz-scroll" data-question-id="${escapeHtml(q.id)}" tabindex="0" role="region" aria-label="Question and answer choices">
            ${stageLabel?`<p class="eyebrow">${stageLabel} · ${escapeHtml(q.difficulty??'')}</p>`:''}
            <div class="question" tabindex="-1">${escapeHtml(q.question)}</div>
            <div class="question-images"></div>
            ${!connected.localOnly&&!record.selection_history.length?`<label class="fine-print"><span>Confidence <small>(optional)</small></span> <select id="answerConfidence"><option value="">Not recorded</option><option value="unsure">Unsure / guessing</option><option value="partial">Partly sure</option><option value="confident">Confident</option></select></label>`:''}

            <div class="options">${hideOptions?'<div class="recall-panel"><p>Try answering from memory before looking at the choices.</p><button class="btn" id="revealOptions">Reveal A–E options</button><p class="fine-print">Only your first selected option counts towards your score.</p></div>':optsHtml}</div>

            <p class="question-feedback" role="status">${record.is_locked?(record.first_try_correct?'Correct on your first answer.':'Correct after a retry. Your first-answer score is unchanged.'):record.selection_history.length?'Not quite. Try another option. Your first answer has been saved.':''}</p>

            ${record.is_locked && q.explanation ? `<details class="explanation"><summary>Explanation and sources</summary><p>${escapeHtml(q.explanation)}</p>${q.optionRationales?`<ul>${Object.entries(q.optionRationales).sort().map(([k,v])=>`<li><strong>${escapeHtml(k)}.</strong> ${escapeHtml(v)}</li>`).join('')}</ul>`:''}${(q.sources || []).map(source => `<p>${escapeHtml(source.title)}<br>${escapeHtml(source.reference)}<br><small>Retrieved ${escapeHtml(source.retrievedAt)}</small></p>`).join('')}</details>` : ''}

            </div>
            <div class="footerBar">
              <div class="quiz-footer-info"><span class="quiz-live-status" role="status"></span>${record.is_locked&&q.explanation?'<button id="reviewExplanation" class="btn ghost small">Explanation ↑</button>':''}</div>
              <div class="row">
                <button id="prevBtn" class="btn secondary" ${state.currentIndex === 0 ? 'disabled' : ''}>← Back</button>
                <button id="nextBtn" class="btn" ${finishDisabled ? 'disabled' : ''}>${isLast ? 'Finish ✓' : 'Next →'}</button>
              </div>
              <div class="warn" id="warn">${finishDisabled ? `Answer skipped question(s) to finish: ${skipped.join(', ')}` : ''}</div>
            </div>

            <div class="kbdhint" aria-hidden="true"><kbd>B</kbd> back · <kbd>Space</kbd> next · tap a number to jump</div>
          </div>
        </section>
      </section>
    `;

    const referenceBtn=app.querySelector('#referenceBtn');
    referenceBtn.onclick=()=>openReferenceValues(referenceBtn);
    showQuestionImages(app.querySelector('.question-images'),q.images);
    const scroll=app.querySelector('.quiz-scroll');if(scroll)scroll.scrollTop=scrollTop;
    app.querySelector('#reviewExplanation')?.addEventListener('click',()=>{const explanation=app.querySelector('.explanation');explanation.open=!explanation.open;if(explanation.open)explanation.scrollIntoView({block:'start',behavior:'instant'});});
    const revealButton = app.querySelector('#revealOptions');
    if(revealButton)revealButton.onclick=async()=>{revealButton.disabled=true;try{if(observation){accrue();observation.optionsRevealedAt??=new Date().toISOString();await saveObservation();}revealedQuestions.add(revealId);renderQuiz();app.querySelector('button.opt')?.focus({preventScroll:true});}catch(e){connected.notify(e.message,true);revealButton.disabled=false;}};
    const confidence=app.querySelector('#answerConfidence');if(confidence){confidence.value=observation?.confidence??'';confidence.onchange=()=>{if(confidence.value)observation.confidence=confidence.value;else delete observation.confidence;void saveObservation().catch(e=>connected.notify(e.message,true));};}
    // Wire option buttons
    app.querySelectorAll('button.opt').forEach(btn => {
      btn.addEventListener('click', () => checkAnswer(btn.dataset.key));
    });

    // Navigator
    app.querySelectorAll('button.navbtn').forEach(btn => {
      btn.addEventListener('click', () => jumpToQuestion(Number(btn.dataset.idx)));
    });

    // Header controls
    const toggleNavBtn = document.getElementById('toggleNavBtn');
    if (toggleNavBtn) toggleNavBtn.addEventListener('click', () => {
      state.navCollapsed = !state.navCollapsed;
      render();
    });

    const homeBtn = document.getElementById('homeBtn');
    if (homeBtn) homeBtn.addEventListener('click', () => {
      if(connected.localOnly)goHome();else connected.show('home');
    });

    // Footer
    document.getElementById('prevBtn').addEventListener('click', prevQuestion);
    document.getElementById('nextBtn').addEventListener('click', () => nextQuestion().catch(e => connected.notify(e.message, true)));

    // Keep the current question's chip visible in the navigator. The whole screen
    // is rebuilt on every render, which resets the rail's scroll — this re-anchors it.
    app.querySelector('button.navbtn.current')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });

    // Restore keyboard focus lost to the full re-render.
    if (state.pendingFocus) {
      const pf = state.pendingFocus;
      state.pendingFocus = null;
      if (pf.type === 'next') {
        const nb = document.getElementById('nextBtn');
        if (nb && !nb.disabled) nb.focus({preventScroll:true});
      } else if (pf.type === 'option') {
        app.querySelector(`button.opt[data-key="${pf.key}"]`)?.focus();
      }
    }
  }

  function renderResults() {
    const stopped = ['ended','discarded'].includes(connected.active?.status);
    const answered=state.answerRecords.filter(r=>r.final_selection!==null).length;
    const total = stopped?answered:state.questions.length;
    const correct = state.score;
    const pct = total ? (correct / total) * 100 : 0;

    const wrongIds = [];
    for (let i = 0; i < state.answerRecords.length; i++) {
      const r = state.answerRecords[i];
      if (!r.first_try_correct && r.final_selection !== null) {
        wrongIds.push(String(state.questions[i].original_q_number));
      }
    }
    const idLabel = state.isRandomOrder ? 'Original IDs' : 'IDs';
    const wrongLine = stopped ? `Saved practice: ${answered}/${state.questions.length} questions answered. No competency credit is awarded for this attempt.` : wrongIds.length
      ? `Wrong on first attempt (${idLabel}): ${escapeHtml(wrongIds.join(', '))}`
      : 'Flawless — every question right on the first try! 🎉';

    app.innerHTML = `
      <section class="card padded results-card">
        <div class="results-hero">
          <div class="results-kicker">${stopped?(connected.active.status==='discarded'?'Discarded attempt':'Session ended early'):'Quiz finished'}</div>
          <div class="score-big"><span class="score-correct">${correct}</span><span class="score-slash">/</span><span class="score-total">${total}</span></div>
          <div class="score-pct">${pct.toFixed(0)}%</div>
          <div class="results-sub">${wrongLine}</div>
        </div>

        <hr class="sep" />

        <div class="row center results-actions">
          <button id="reportBtn" class="btn">View detailed report</button>
          <button id="retakeBtn" class="btn secondary">Retake this quiz</button>
          <button id="homeBtn" class="btn ghost">Load new quiz</button>
        </div>
      </section>
    `;

    document.getElementById('reportBtn').addEventListener('click', () => {
      openModal('Detailed results report', buildDetailedReportText());
    });
    document.getElementById('retakeBtn').addEventListener('click', () => retakeQuiz().catch(e => connected.notify(e.message, true)));
    document.getElementById('homeBtn').addEventListener('click', setScreenInput);
  }

  function escapeHtml(s) {
    return String(s ?? '').replace(/[&<>"]/g, c => ({
      '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'
    }[c]));
  }

  // ---- Top controls ----
  function initTopControls() {
    // Theme select
    themeSelect.innerHTML = Object.keys(THEMES).map(name => `<option value="${name}">${name}</option>`).join('');
    themeSelect.addEventListener('change', () => {
      state.themeName = themeSelect.value;
      setCSSVars(THEMES[state.themeName]); // theme is pure CSS variables — no full re-render needed
      savePrefs();
    });

    // Font slider — update the CSS variable live; persist once when the drag ends.
    fontSize.addEventListener('input', () => {
      state.fontSize = clamp(Number(fontSize.value), 10, 30);
      document.documentElement.style.setProperty('--fs', `${state.fontSize}px`);
      syncTopbarHeight();
    });
    fontSize.addEventListener('change', () => savePrefs());

    // Random toggle
    randomToggle.addEventListener('change', () => {
      // Only applies before a quiz starts
      if (state.screen !== 'input') {
        randomToggle.checked = state.isRandomOrder;
        return;
      }
      state.isRandomOrder = !!randomToggle.checked;
      savePrefs();
      randomToggleLabel.textContent = state.isRandomOrder ? 'Random' : 'Original';
    });

    // Modal copy
    copyModalBtn.addEventListener('click', (e) => {
      e.preventDefault(); // keep dialog open
      copyToClipboard(modalText.value).then(() => {
        copyModalBtn.textContent = 'Copied!';
        setTimeout(() => copyModalBtn.textContent = 'Copy to clipboard', 1400);
      }).catch(() => alert('Could not copy to clipboard in this browser.'));
    });
  }

  // ---- Keyboard support (like your Tkinter) ----
  function initKeyboard() {
    window.addEventListener('keydown', (e) => {
      // Ignore keys when typing into inputs/textarea
      const tag = (document.activeElement?.tagName || '').toLowerCase();
      if (tag === 'textarea' || tag === 'input' || tag === 'select') return;

      const key = (e.key || '').toLowerCase();

      if (state.screen === 'quiz' && connected.tab === 'quiz' && !document.querySelector('dialog[open]')) {
        if (key === 'b') prevQuestion();
        if (key === ' ' && !e.target.closest?.('#referenceBtn,.image-preview')) {
          e.preventDefault();
          nextQuestion().catch(error => connected.notify(error.message, true));
        }
      }

      // secret key => show serial
      state.keyBuf.push(key);
      if (state.keyBuf.length > SECRET.length) state.keyBuf.shift();
      if (SECRET.every((k, i) => state.keyBuf[i] === k)) {
        alert(`This copy is registered with serial:\n${SERIAL}`);
        state.keyBuf = [];
      }
    });
  }

  // ---- Service worker (offline) ----
  function initServiceWorker() {
    if (!('serviceWorker' in navigator)) return;
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    });
  }

  // ---- Layout ----
  // Publish the (variable) sticky-topbar height so the desktop quiz shell can
  // size the full-height sidebar rail without magic numbers.
  function syncTopbarHeight() {
    const tb = document.querySelector('.topbar');
    if (tb) document.documentElement.style.setProperty('--topbar-h', `${tb.offsetHeight}px`);
  }

  // ---- Boot ----
  window.synapseQuestions = async () => {
    if (state.screen !== 'input') return state.originalQuestionsBackup;
    const pasted = document.getElementById('paste')?.value || '';
    const file = document.getElementById('file')?.files?.[0];
    return parseQuestions(pasted.trim() ? pasted : file ? await file.text() : '');
  };
  document.addEventListener('synapse:import', () => {if(state.screen!=='input')goHome();});
  document.addEventListener('synapse:pack', e => {
    state.originalQuestionsBackup = e.detail.questions;
    retakeQuiz().catch(error => connected.notify(error.message, true));
  });
  document.addEventListener('synapse:session', e => {
    const { pack, session } = e.detail;
    state.originalQuestionsBackup = pack.questions;
    state.questions = session.order.map(id => pack.questions.find(q => q.id === id));
    const result = replay(pack.questions, session.events);
    state.answerRecords = state.questions.map(q => result.records[q.id]);
    state.score = result.score;
    state.currentIndex = session.currentIndex;
    state.isRandomOrder = state.questions.some((q,i) => q.id !== pack.questions[i].id);
    state.screen = ['completed','ended','discarded'].includes(session.status) || session.needsCompletion ? 'results' : 'quiz';
    render();
  });
  loadPrefs();
  initTopControls();
  initKeyboard();
  initServiceWorker();
  syncTopbarHeight();
  window.addEventListener('resize', syncTopbarHeight);
  render();
  connected.init().catch(e => connected.notify(e.message, true));

})();
