try {
  const response = await fetch('http://127.0.0.1:3000/api/health', { signal: AbortSignal.timeout(1500) });
  const health = await response.json();
  if (!response.ok || !health.ok || health.apiPauseSeconds !== 65) process.exitCode = 1;
  else console.log(JSON.stringify({ ok: true, apiKeyConfigured: health.apiKeyConfigured, apiPauseSeconds: health.apiPauseSeconds, modelPauseSeconds: health.modelPauseSeconds }));
} catch { process.exitCode = 1; }
