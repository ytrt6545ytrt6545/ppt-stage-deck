// ============================================================================
// 🧪 Test Suite: Vox 文字速投、自動分頁、SRT/LRC 時間軸、錄音永久保留與明確刪除閉環
// ============================================================================

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  splitTextIntoSentences,
  paginateTextDeck,
  parseSrtOrLrc,
  findSentenceIndexByTime,
  normalizeTextDeckPayload
} from '../src/core/text-deck-logic.mjs';
import { DeckStateMachine, DECK_ACTIONS } from '../src/core/deck-state-machine.mjs';
import { createPptStageServer, ensureDeskProfileMicPermission } from '../server.mjs';

test('[TextDeck-1] 智慧標點斷句 vs 換行斷句與自動分頁字級連動', () => {
  const sample = '第一句法音清淨。第二句智慧如海！第三句究竟圓滿？\n第四段獨立成句';
  const byPunct = splitTextIntoSentences(sample, 'punctuation');
  assert.deepEqual(byPunct, [
    '第一句法音清淨。',
    '第二句智慧如海！',
    '第三句究竟圓滿？',
    '第四段獨立成句'
  ]);

  const byNewline = splitTextIntoSentences(sample, 'newline');
  assert.equal(byNewline.length, 2);

  // 長文在較小字級頁數較少，調大字級後頁數必增加且每句都能對應正確頁碼
  const longText = Array.from({ length: 18 }, (_, i) => `第${i + 1}句測試長段文字閱讀與自動分頁排版效果。`).join('');
  const smallLayout = paginateTextDeck({ text: longText, fontSize: 36, contentWidthPct: 86 });
  const largeLayout = paginateTextDeck({ text: longText, fontSize: 88, contentWidthPct: 80 });

  assert.ok(largeLayout.totalPages > smallLayout.totalPages, '字級調大後總頁數應增加');
  assert.equal(largeLayout.sentenceToPage.length, largeLayout.sentences.length);
  assert.equal(largeLayout.sentenceToPage[0], 0);
  assert.equal(largeLayout.sentenceToPage[largeLayout.sentences.length - 1], largeLayout.totalPages - 1);
});

test('[TextDeck-2] SRT / LRC 字幕解析與依音檔秒數跟讀命中', () => {
  const lrc = '[00:00.00]第一句開始\n[00:04.50]第二句接續\n[00:10.20]第三句結尾';
  const lrcEntries = parseSrtOrLrc(lrc);
  assert.equal(lrcEntries.length, 3);
  assert.equal(lrcEntries[1].time, 4.5);
  assert.equal(lrcEntries[1].text, '第二句接續');

  const srt = '1\n00:00:01,200 --> 00:00:03,800\n第一段\n\n2\n00:00:05,000 --> 00:00:08,000\n第二段';
  const srtEntries = parseSrtOrLrc(srt);
  assert.equal(srtEntries.length, 2);
  assert.equal(srtEntries[0].time, 1.2);
  assert.equal(srtEntries[1].time, 5);

  const cues = [0, 4.5, 10.2];
  assert.equal(findSentenceIndexByTime(cues, 0.5), 0);
  assert.equal(findSentenceIndexByTime(cues, 4.6), 1);
  assert.equal(findSentenceIndexByTime(cues, 12.0), 2);
});

test('[TextDeck-3] 狀態機：無音檔翻頁與有音檔 CUT 上 PGM 就緒待命不偷播閉環', () => {
  const sm = new DeckStateMachine({ cleanColdBoot: true });

  // 1. 無音檔文字卡：強制 displayMode = 'page'，PVW 翻頁後 CUT 上 PGM
  const longText = Array.from({ length: 14 }, (_, i) => `第${i + 1}句無音檔自動分頁檢驗文字。`).join('');
  let st = sm.dispatch(DECK_ACTIONS.LOAD_TEXT_PVW, {
    textDeck: { id: 'tx-no-audio', title: '無音檔經文', text: longText, fontSize: 80, displayMode: 'focus' }
  });
  assert.equal(st.pvwMedia.type, 'text');
  assert.equal(st.pvwMedia.hasAudio, false);
  assert.equal(st.pvwMedia.displayMode, 'page', '無音檔時強制為整頁自動分頁');
  assert.ok(st.pvwMedia.totalPages >= 2);

  st = sm.dispatch(DECK_ACTIONS.PVW_NEXT);
  assert.equal(st.pvwMedia.currentPage, 1);

  st = sm.dispatch(DECK_ACTIONS.CUT_SWAP);
  assert.equal(st.outputMode, 'text');
  assert.equal(st.activeMedia.id, 'tx-no-audio');
  assert.equal(st.activeMedia.currentPage, 1);

  // 2. 有音檔文字卡：CUT 上 PGM 時強制 isPlaying = false（就緒待命不自動偷播）
  st = sm.dispatch(DECK_ACTIONS.LOAD_TEXT_PVW, {
    textDeck: {
      id: 'tx-with-audio',
      title: '帶音檔導讀',
      text: '甲句。乙句。丙句。',
      fontSize: 64,
      audioId: 'rec_demo',
      audioUrl: '/recordings/demo.webm',
      displayMode: 'focus',
      isPlaying: true
    }
  });
  st = sm.dispatch(DECK_ACTIONS.CUT_SWAP);
  assert.equal(st.outputMode, 'text');
  assert.equal(st.activeMedia.id, 'tx-with-audio');
  assert.equal(st.activeMedia.hasAudio, true);
  assert.equal(st.activeMedia.displayMode, 'focus');
  assert.equal(st.activeMedia.isPlaying, false, '有音檔文字卡 CUT 上 PGM 必須就緒待命不自動播放');

  // 啟動播放並推進下一句
  st = sm.dispatch(DECK_ACTIONS.UPDATE_PGM_TEXT_STATE, { isPlaying: true });
  assert.equal(st.activeMedia.isPlaying, true);
  st = sm.dispatch(DECK_ACTIONS.PGM_NEXT);
  assert.equal(st.activeMedia.currentSentence, 1);

  // 再次 CUT 退回 PVW：強制停止播音
  st = sm.dispatch(DECK_ACTIONS.CUT_SWAP);
  assert.equal(st.pvwMedia.id, 'tx-with-audio');
  assert.equal(st.pvwMedia.isPlaying, false);
});

test('[TextDeck-4] 伺服器整合：錄音上傳永久保留 (退出不刪除) + 文字卡綁定 + 明確刪除並自動解綁', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ppt-stage-text-rec-'));
  const slidesDir = path.join(tmpRoot, 'slides');
  const videosDir = path.join(tmpRoot, 'videos');
  const previewsDir = path.join(tmpRoot, 'previews');
  const imagesDir = path.join(tmpRoot, 'images');
  const audiosDir = path.join(tmpRoot, 'audios');
  const recordingsDir = path.join(tmpRoot, 'recordings');
  const textsDir = path.join(tmpRoot, 'texts');
  const keyVisualDir = path.join(tmpRoot, 'key-visual');

  const srv = await createPptStageServer({
    port: 0,
    mockPpt: true,
    slidesDir,
    videosDir,
    previewsDir,
    imagesDir,
    audiosDir,
    recordingsDir,
    textsDir,
    keyVisualDir
  });

  try {
    const base = `http://127.0.0.1:${srv.port}`;

    // 1. 放一個一般暫存音檔 (退出時應被清) + 上傳一個內建錄音 .webm (退出時絕不可被清)
    fs.writeFileSync(path.join(audiosDir, 'temp-bgm.mp3'), Buffer.from('FAKE_MP3'));
    const recRes = await fetch(`${base}/api/recordings/upload?filename=${encodeURIComponent('現場口白.webm')}`, {
      method: 'POST',
      headers: { 'Content-Type': 'audio/webm' },
      body: Buffer.from('FAKE_WEBM_AUDIO_BYTES')
    });
    const recData = await recRes.json();
    assert.equal(recData.ok, true);
    assert.ok(recData.recording);
    assert.equal(recData.recording.isRecording, true);
    assert.ok(fs.existsSync(path.join(recordingsDir, '現場口白.webm')));

    // 驗證 /recordings/ 串流可讀
    const streamRes = await fetch(`${base}${recData.recording.url}`);
    assert.equal(streamRes.status, 200);
    assert.equal(streamRes.headers.get('content-type'), 'audio/webm');

    // 2. 儲存一張綁定該錄音的文字卡
    const saveRes = await fetch(`${base}/api/texts/save`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: 'card-01',
        title: '開示法語',
        text: '第一句。第二句。',
        fontSize: 60,
        audioId: recData.recording.id,
        audioUrl: recData.recording.url,
        audioFileName: recData.recording.fileName,
        audioTitle: recData.recording.title,
        cues: [0, 3.2]
      })
    });
    const saveData = await saveRes.json();
    assert.equal(saveData.ok, true);
    assert.equal(saveData.textDeck.hasAudio, true);
    assert.ok(fs.existsSync(path.join(textsDir, 'card-01.json')));

    // 3. 觸發正常退出 (/api/shutdown?noExit=1)：驗證一般 audiosDir 被清空，但 recordingsDir 與 textsDir 完整保留！
    const shutRes = await fetch(`${base}/api/shutdown?noExit=1`, { method: 'POST' });
    const shutData = await shutRes.json();
    assert.equal(shutData.ok, true);
    assert.equal(fs.existsSync(path.join(audiosDir, 'temp-bgm.mp3')), false, '一般音檔退出時應清除');
    assert.equal(fs.existsSync(path.join(recordingsDir, '現場口白.webm')), true, '錄音檔退出時絕不可刪除');
    assert.equal(fs.existsSync(path.join(textsDir, 'card-01.json')), true, '文字卡退出時絕不可刪除');
  } finally {
    await srv.close().catch(() => {});
  }

  // 4. 重啟伺服器：驗證錄音檔與文字卡自動載入，且透過明確刪除 API 可永久刪除錄音並自動解除文字卡綁定
  const srv2 = await createPptStageServer({
    port: 0,
    mockPpt: true,
    slidesDir,
    videosDir,
    previewsDir,
    imagesDir,
    audiosDir,
    recordingsDir,
    textsDir,
    keyVisualDir
  });

  try {
    const base2 = `http://127.0.0.1:${srv2.port}`;
    const stateRes = await fetch(`${base2}/api/state`);
    const stateJson = await stateRes.json();
    const recItem = stateJson.state.audioPool.find((a) => a.isRecording && a.fileName === '現場口白.webm');
    assert.ok(recItem, '重啟後錄音檔應依然在素材列中');
    assert.equal(stateJson.state.textPool.length, 1, '重啟後文字卡應依然在流程隊列中');

    // 明確永久刪除該錄音
    const delAudioRes = await fetch(`${base2}/api/assets/delete-audio`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: recItem.id, fileName: recItem.fileName, isRecording: true })
    });
    const delAudioData = await delAudioRes.json();
    assert.equal(delAudioData.ok, true);
    assert.deepEqual(delAudioData.unboundTextIds, ['card-01']);
    assert.equal(fs.existsSync(path.join(recordingsDir, '現場口白.webm')), false, '永久刪除後硬碟檔案應移除');

    const updatedCard = delAudioData.state.textPool.find((t) => t.id === 'card-01');
    assert.equal(updatedCard.hasAudio, false, '刪除綁定音檔後文字卡應自動解除綁定');
    assert.equal(updatedCard.audioId, null);

    // 明確永久刪除文字卡
    const delTextRes = await fetch(`${base2}/api/texts/delete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: 'card-01' })
    });
    const delTextData = await delTextRes.json();
    assert.equal(delTextData.ok, true);
    assert.equal(fs.existsSync(path.join(textsDir, 'card-01.json')), false);
    assert.equal(delTextData.state.textPool.length, 0);
  } finally {
    await srv2.close().catch(() => {});
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('[TextDeck-5] 伺服器整合：錄音檔重新命名 (/api/recordings/rename) 同步更新硬碟檔案、素材列與綁定文字卡，並防重名覆寫', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ppt-stage-rec-rename-'));
  const slidesDir = path.join(tmpRoot, 'slides');
  const videosDir = path.join(tmpRoot, 'videos');
  const previewsDir = path.join(tmpRoot, 'previews');
  const imagesDir = path.join(tmpRoot, 'images');
  const audiosDir = path.join(tmpRoot, 'audios');
  const recordingsDir = path.join(tmpRoot, 'recordings');
  const textsDir = path.join(tmpRoot, 'texts');
  const keyVisualDir = path.join(tmpRoot, 'key-visual');

  const srv = await createPptStageServer({
    port: 0,
    mockPpt: true,
    slidesDir,
    videosDir,
    previewsDir,
    imagesDir,
    audiosDir,
    recordingsDir,
    textsDir,
    keyVisualDir
  });

  try {
    const base = `http://127.0.0.1:${srv.port}`;

    // 1. 上傳兩份錄音檔
    const r1 = await (await fetch(`${base}/api/recordings/upload?filename=${encodeURIComponent('原始錄音_01.webm')}`, {
      method: 'POST',
      headers: { 'Content-Type': 'audio/webm' },
      body: Buffer.from('AUDIO_ONE')
    })).json();
    await fetch(`${base}/api/recordings/upload?filename=${encodeURIComponent('已存在錄音.webm')}`, {
      method: 'POST',
      headers: { 'Content-Type': 'audio/webm' },
      body: Buffer.from('AUDIO_TWO')
    });
    assert.equal(r1.ok, true);

    // 2. 儲存一張綁定「原始錄音_01.webm」的文字卡
    const saved = await (await fetch(`${base}/api/texts/save`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: 'card-rename-01',
        title: '改名測試卡',
        text: '第一句。\n第二句。',
        audioId: r1.recording.id,
        audioUrl: r1.recording.url,
        audioFileName: r1.recording.fileName,
        audioTitle: r1.recording.title
      })
    })).json();
    assert.equal(saved.ok, true);

    // 3. 嘗試改成已存在檔名應被拒絕 (400)
    const dupRes = await fetch(`${base}/api/recordings/rename`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: r1.recording.id, fileName: r1.recording.fileName, newTitle: '已存在錄音' })
    });
    assert.equal(dupRes.status, 400);

    // 4. 正常改名為「開場致詞_正式版」
    const renameRes = await fetch(`${base}/api/recordings/rename`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: r1.recording.id, fileName: r1.recording.fileName, newTitle: '開場致詞_正式版' })
    });
    const renameData = await renameRes.json();
    assert.equal(renameData.ok, true);
    assert.equal(renameData.recording.fileName, '開場致詞_正式版.webm');
    assert.deepEqual(renameData.updatedTextIds, ['card-rename-01']);
    assert.equal(fs.existsSync(path.join(recordingsDir, '原始錄音_01.webm')), false);
    assert.equal(fs.existsSync(path.join(recordingsDir, '開場致詞_正式版.webm')), true);

    // 5. 驗證文字卡綁定資訊同步更新且新 URL 可串流
    const updatedCard = renameData.state.textPool.find((t) => t.id === 'card-rename-01');
    assert.equal(updatedCard.audioFileName, '開場致詞_正式版.webm');
    assert.equal(updatedCard.audioUrl, `/recordings/${encodeURIComponent('開場致詞_正式版.webm')}`);
    const streamRes = await fetch(`${base}${updatedCard.audioUrl}`);
    assert.equal(streamRes.status, 200);
  } finally {
    await srv.close().catch(() => {});
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('[TextDeck-6] 前端錄音體驗硬鎖：麥克風真實名稱簽章刷新、即時音量條 (VU Meter) 與改名/下載控制項審查', () => {
  const projectRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
  const indexHtml = fs.readFileSync(path.join(projectRoot, 'public', 'index.html'), 'utf8');
  const appJs = fs.readFileSync(path.join(projectRoot, 'public', 'app.js'), 'utf8');
  const stylesCss = fs.readFileSync(path.join(projectRoot, 'public', 'styles.css'), 'utf8');

  assert.ok(indexHtml.includes('id="btnRefreshTextMics"'), 'index.html 必須提供麥克風重新偵測按鈕');
  assert.ok(indexHtml.includes('id="textRecordMeterWrap"') && indexHtml.includes('id="textRecordMeterFill"'), 'index.html 必須提供即時音量監測條');
  assert.ok(indexHtml.includes('id="btnTextRenameAudio"') && indexHtml.includes('id="btnTextDownloadAudio"'), 'index.html 必須提供錄音改名與下載匯出按鈕');
  assert.ok(stylesCss.includes('.text-rec-meter-wrap') && stylesCss.includes('.text-rec-meter-fill'), 'styles.css 必須定義音量條樣式');
  assert.ok(appJs.includes('lastEnumeratedMicsSignature') && appJs.includes('requestPermission'), 'app.js 必須以 deviceId+label 簽章刷新麥克風真實名稱');
  assert.ok(appJs.includes('startRecordingMeter') && appJs.includes('stopRecordingMeter'), 'app.js 必須實作即時音量監測條與完整銷毀');
  assert.ok(appJs.includes('/api/recordings/rename'), 'app.js 必須串接錄音重新命名 API');
  assert.ok(appJs.includes('formatMicPermissionError'), 'app.js 必須具備麥克風權限失敗中文排解引導');
});

test('[TextDeck-7] 主控台獨立 Profile 麥克風預授權 (ensureDeskProfileMicPermission)：自動寫入 ALLOW 且覆蓋既有封鎖紀錄', () => {
  const tmpProfile = fs.mkdtempSync(path.join(os.tmpdir(), 'ppt-stage-mic-pref-'));
  try {
    const ok1 = ensureDeskProfileMicPermission(tmpProfile, 'http://127.0.0.1:8890');
    assert.equal(ok1, true);
    const prefPath = path.join(tmpProfile, 'Default', 'Preferences');
    const prefs1 = JSON.parse(fs.readFileSync(prefPath, 'utf8'));
    assert.equal(prefs1.profile.content_settings.exceptions.media_stream_mic['http://127.0.0.1:8890,*'].setting, 1);
    assert.equal(prefs1.profile.content_settings.exceptions.media_stream_mic['http://localhost:8890,*'].setting, 1);

    // 模擬先前曾遭封鎖 (setting: 2) 且保留其他無關設定
    prefs1.customFlag = 'keep-me';
    prefs1.profile.content_settings.exceptions.media_stream_mic['http://127.0.0.1:8890,*'].setting = 2;
    fs.writeFileSync(prefPath, JSON.stringify(prefs1), 'utf8');

    const ok2 = ensureDeskProfileMicPermission(tmpProfile, 'http://127.0.0.1:8890');
    assert.equal(ok2, true);
    const prefs2 = JSON.parse(fs.readFileSync(prefPath, 'utf8'));
    assert.equal(prefs2.customFlag, 'keep-me', '既有其他瀏覽器偏好設定必須完整保留');
    assert.equal(prefs2.profile.content_settings.exceptions.media_stream_mic['http://127.0.0.1:8890,*'].setting, 1, '既有封鎖紀錄應自動重設為允許 (1)');
  } finally {
    fs.rmSync(tmpProfile, { recursive: true, force: true });
  }
});

test('[TextDeck-8] 方案 B Windows 原生 WASAPI 一鍵靜默系統錄音與系統＋麥克風混音 API 整合閉環', async () => {
  const projectRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
  const indexHtml = fs.readFileSync(path.join(projectRoot, 'public', 'index.html'), 'utf8');
  const appJs = fs.readFileSync(path.join(projectRoot, 'public', 'app.js'), 'utf8');

  assert.ok(indexHtml.includes('value="__system_audio__"'), 'index.html 必須提供本機系統聲音一鍵直錄選項');
  assert.ok(indexHtml.includes('value="__system_plus_mic__"'), 'index.html 必須提供系統聲音＋麥克風一鍵混音選項');
  assert.ok(appJs.includes('/api/recordings/system/start') && appJs.includes('/api/recordings/system/stop'), 'app.js 必須串接後端 WASAPI 系統錄音 API');
  assert.ok(appJs.includes('SYSTEM_REC_LEVEL'), 'app.js 必須接收 WebSocket SYSTEM_REC_LEVEL 更新音量條');
  assert.equal(appJs.includes('getDisplayMedia'), false, '方案 B 應完全移除繁瑣的 getDisplayMedia 分享彈窗');
  assert.ok(fs.existsSync(path.join(projectRoot, 'scripts', 'wasapi-loopback-recorder.ps1')), '必須存在原生 WASAPI PowerShell 錄音腳本');

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ppt-stage-wasapi-api-'));
  const srv = await createPptStageServer({
    port: 0,
    mockPpt: true,
    slidesDir: path.join(tmpRoot, 'slides'),
    videosDir: path.join(tmpRoot, 'videos'),
    previewsDir: path.join(tmpRoot, 'previews'),
    imagesDir: path.join(tmpRoot, 'images'),
    audiosDir: path.join(tmpRoot, 'audios'),
    recordingsDir: path.join(tmpRoot, 'recordings'),
    textsDir: path.join(tmpRoot, 'texts'),
    keyVisualDir: path.join(tmpRoot, 'key-visual')
  });

  try {
    const base = `http://127.0.0.1:${srv.port}`;

    // 1. 啟動系統＋麥克風混音一鍵直錄
    const startRes = await fetch(`${base}/api/recordings/system/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fileName: '法會系統混音.wav', mode: 'system_plus_mic' })
    });
    const startData = await startRes.json();
    assert.equal(startData.ok, true);
    assert.equal(startData.status.active, true);
    assert.equal(startData.status.mode, 'system_plus_mic');

    // 2. 查詢狀態應顯示進行中
    const statusData = await (await fetch(`${base}/api/recordings/system/status`)).json();
    assert.equal(statusData.status.active, true);

    // 3. 停止並存檔：驗證 .wav 落地於 recordingsDir、自動出現在 audioPool 且可 HTTP 串流
    const stopData = await (await fetch(`${base}/api/recordings/system/stop`, { method: 'POST' })).json();
    assert.equal(stopData.ok, true);
    assert.equal(stopData.fileName, '法會系統混音.wav');
    assert.ok(stopData.recording && stopData.recording.isRecording === true);
    assert.ok(fs.existsSync(path.join(tmpRoot, 'recordings', '法會系統混音.wav')));

    const streamRes = await fetch(`${base}${stopData.recording.url}`);
    assert.equal(streamRes.status, 200);
    assert.equal(streamRes.headers.get('content-type'), 'audio/wav');
  } finally {
    await srv.close().catch(() => {});
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('[TextDeck-9] 文字速投「📌 設為預設」按鈕（方案 A）：持久化預設樣式跨退場與重啟保留，不污染文字卡清單且不覆蓋既有舊卡', async () => {
  const projectRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
  const indexHtml = fs.readFileSync(path.join(projectRoot, 'public', 'index.html'), 'utf8');
  const appJs = fs.readFileSync(path.join(projectRoot, 'public', 'app.js'), 'utf8');
  assert.ok(indexHtml.includes('id="btnTextSaveDefault"'), 'index.html 文字速投必須提供 btnTextSaveDefault 設為預設按鈕');
  assert.ok(appJs.includes('/api/texts/default-style'), 'app.js 必須串接 /api/texts/default-style API');

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ppt-stage-text-default-'));
  const dirs = {
    slidesDir: path.join(tmpRoot, 'slides'),
    videosDir: path.join(tmpRoot, 'videos'),
    previewsDir: path.join(tmpRoot, 'previews'),
    imagesDir: path.join(tmpRoot, 'images'),
    audiosDir: path.join(tmpRoot, 'audios'),
    recordingsDir: path.join(tmpRoot, 'recordings'),
    textsDir: path.join(tmpRoot, 'texts'),
    keyVisualDir: path.join(tmpRoot, 'key-visual')
  };

  const srv1 = await createPptStageServer({ port: 0, mockPpt: true, ...dirs });
  try {
    const base1 = `http://127.0.0.1:${srv1.port}`;

    // 1. 先存一張舊文字卡（字級 52、靠左、dark）
    await fetch(`${base1}/api/texts/save`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: 'existing-card',
        title: '既有文字卡',
        text: '保持原樣不被覆蓋。',
        fontSize: 52,
        align: 'left',
        theme: 'dark'
      })
    });

    // 2. 按下「📌 設為預設」儲存新預設樣式（字級 78、版寬 90%、行距 1.8、暖黃護眼、置中、換行斷句）
    const defRes = await fetch(`${base1}/api/texts/default-style`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fontSize: 78,
        contentWidthPct: 90,
        lineHeight: 1.8,
        theme: 'warm',
        align: 'center',
        splitMode: 'newline',
        displayMode: 'focus'
      })
    }).then((r) => r.json());
    assert.equal(defRes.ok, true);
    assert.equal(defRes.defaultStyle.fontSize, 78);
    assert.equal(defRes.defaultStyle.contentWidthPct, 90);
    assert.equal(defRes.defaultStyle.lineHeight, 1.8);
    assert.equal(defRes.defaultStyle.theme, 'warm');
    assert.equal(defRes.defaultStyle.align, 'center');
    assert.equal(defRes.defaultStyle.splitMode, 'newline');
    assert.equal(defRes.defaultStyle.displayMode, 'focus');

    // _default-style.json 絕不可被當成一般文字卡掃進 textPool
    assert.equal(defRes.state.textPool.length, 1);
    assert.equal(defRes.state.textPool[0].id, 'existing-card');
    assert.equal(defRes.state.textPool[0].fontSize, 52, '方案 A：舊文字卡樣式保持不動');

    // 3. 觸發正常退出清理 (/api/shutdown?noExit=1)
    await fetch(`${base1}/api/shutdown?noExit=1`, { method: 'POST' });
  } finally {
    await srv1.close().catch(() => {});
  }

  // 4. 重啟軟體：驗證預設樣式完整從硬碟載入回 state.textDefaultStyle 且未混入 textPool
  const srv2 = await createPptStageServer({ port: 0, mockPpt: true, ...dirs });
  try {
    const base2 = `http://127.0.0.1:${srv2.port}`;
    const stData = await (await fetch(`${base2}/api/state`)).json();
    assert.equal(stData.state.textDefaultStyle?.fontSize, 78);
    assert.equal(stData.state.textDefaultStyle?.contentWidthPct, 90);
    assert.equal(stData.state.textDefaultStyle?.lineHeight, 1.8);
    assert.equal(stData.state.textDefaultStyle?.theme, 'warm');
    assert.equal(stData.state.textDefaultStyle?.align, 'center');
    assert.equal(stData.state.textDefaultStyle?.splitMode, 'newline');
    assert.equal(stData.state.textPool.length, 1);
    assert.equal(stData.state.textPool[0].fontSize, 52);
  } finally {
    await srv2.close().catch(() => {});
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
