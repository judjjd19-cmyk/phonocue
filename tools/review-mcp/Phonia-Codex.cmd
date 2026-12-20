@echo off
setlocal
cd /d "%~dp0"
where codex.cmd >nul 2>&1 || (echo Codex CLI is required. & pause & exit /b 1)
where node.exe >nul 2>&1 || (echo Node.js 20.19+ is required. & pause & exit /b 1)
set "PHONIA_PORT=47831"
set "CODEX_HOME=%LOCALAPPDATA%\PhoniaReview\codex"
if not exist "%CODEX_HOME%" mkdir "%CODEX_HOME%" || exit /b 1
if /i "%~1"=="--check" (
  call codex.cmd mcp get phonia_review -c "mcp_servers.phonia_review.command='node'" -c "mcp_servers.phonia_review.args=['%~dp0server.mjs']" --json
  exit /b
)
echo After Codex starts, open http://127.0.0.1:47831/?app=1
echo Open a recording and connect MCP in the review panel.
call codex.cmd --sandbox read-only -c "mcp_servers.phonia_review.command='node'" -c "mcp_servers.phonia_review.args=['%~dp0server.mjs']" "Use only the phonia_review MCP tools for this task. Speak Korean. Call review_status, give the editor link and wait until I connect. On a labeling request, lead the work: use review_status to read the selected time or frequency box, then label_context on the requested spans, use review_scan if helpful, and submit label_propose_batch drafts with measured evidence. Use label_revise_draft and its revision number to correct only your untouched drafts. The human reviews the drafts. Do not ask the human to label from scratch. Do not invent lyrics or claim to hear audio. Ask one listening question at a time, first for activeId when pending. Keep the discussion inside Phonia. During active review use review_messages with the returned after cursor and wait_seconds=20, answer human messages via review_reply in Korean, citing exact time and frequency marks. While reviewing, recheck after timeout up to three times, then pause until asked. Stop on disconnect or user request. Read review_item to confirm each human decision and summarize outstanding and deferred items. Do not use shell, browser or file tools. Never make a decision for the listener."
if errorlevel 1 pause
