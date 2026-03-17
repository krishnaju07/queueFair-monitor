import React, { useState, useEffect, useRef } from 'react';
import {
  AlertCircle,
  CheckCircle,
  Clock,
  Bell,
  Settings,
  RefreshCw,
  Pause,
  Play,
  Copy,
  Check,
} from 'lucide-react';
import './style.css';

const QueueFairMonitor = () => {
  // Environment Variables
  const ENV_QUEUE_FAIR_URL =
    process.env.REACT_APP_QUEUE_FAIR_URL ||
    'https://files.queue-fair.net/paytminsider/queue-fair-settings.js';
  const ENV_BOT_TOKEN = process.env.REACT_APP_TELEGRAM_BOT_TOKEN || '';
  const ENV_CHAT_ID = process.env.REACT_APP_TELEGRAM_CHAT_ID || '';
  const ENV_DEBUG_MODE = process.env.REACT_APP_DEBUG_MODE === 'true';
  const ENV_ENABLE_ALERTS =
    process.env.REACT_APP_ENABLE_TELEGRAM_ALERTS !== 'false';

  // State Management
  const [queues, setQueues] = useState([]);
  const [isMonitoring, setIsMonitoring] = useState(false);
  const [lastChecked, setLastChecked] = useState(null);
  const [checkInterval, setCheckInterval] = useState(60);
  const [alerts, setAlerts] = useState([]);
  const [showConfig, setShowConfig] = useState(false);
  const [showEnvInfo, setShowEnvInfo] = useState(false);

  // Configuration State
  const [telegramBotToken, setTelegramBotToken] = useState(
    localStorage.getItem('telegramBotToken') || ENV_BOT_TOKEN
  );
  const [telegramChatId, setTelegramChatId] = useState(
    localStorage.getItem('telegramChatId') || ENV_CHAT_ID
  );
  const [fileUrl, setFileUrl] = useState(
    localStorage.getItem('fileUrl') || ENV_QUEUE_FAIR_URL
  );
  const [useEnvVars, setUseEnvVars] = useState(
    localStorage.getItem('useEnvVars') === 'true'
  );

  // UI State
  const [status, setStatus] = useState('idle');
  const [statusMessage, setStatusMessage] = useState('');
  const [copiedField, setCopiedField] = useState(null);

  // Refs
  const previousDataRef = useRef(null);
  const intervalRef = useRef(null);
  const requestCountRef = useRef(0);

  // Debug logging
  const log = (message, data = null) => {
    if (ENV_DEBUG_MODE) {
      console.log(`[QF-Monitor] ${message}`, data || '');
    }
  };

  log('Component Mounted', {
    ENV_QUEUE_FAIR_URL,
    ENV_BOT_TOKEN: '***',
    ENV_CHAT_ID: '***',
  });

  // Get active configuration (env or localStorage)
  const getActiveConfig = () => {
    const finalUseEnv = useEnvVars && (ENV_BOT_TOKEN || ENV_CHAT_ID);

    return {
      fileUrl: fileUrl || ENV_QUEUE_FAIR_URL,
      botToken: finalUseEnv ? ENV_BOT_TOKEN : telegramBotToken,
      chatId: finalUseEnv ? ENV_CHAT_ID : telegramChatId,
      isUsingEnv: finalUseEnv,
    };
  };

  // Copy to clipboard
  const copyToClipboard = async (text, fieldName) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedField(fieldName);
      setTimeout(() => setCopiedField(null), 2000);
    } catch (err) {
      console.error('Failed to copy:', err);
    }
  };

  // CORS-friendly fetch with cache busting
  const fetchWithCacheBust = async (url) => {
    try {
      log('Fetching from:', url);

      const timestamp = Date.now();
      const separator = url.includes('?') ? '&' : '?';
      const bustUrl = `${url}${separator}t=${timestamp}`;

      const response = await fetch(bustUrl, {
        method: 'GET',
        mode: 'cors',
        cache: 'no-store',
        headers: {
          'Cache-Control': 'no-cache, no-store, must-revalidate',
          Pragma: 'no-cache',
          Expires: '0',
          Accept: '*/*',
        },
      });

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}: ${response.statusText}`);
      }

      const content = await response.text();
      log('Response received, content length:', content.length);
      return content;
    } catch (error) {
      log('Fetch error:', error.message);
      throw error;
    }
  };

  // Parse queue settings
  const parseQueueSettings = (jsContent) => {
    try {
      if (!jsContent || typeof jsContent !== 'string') {
        throw new Error('Invalid content type');
      }

      const match = jsContent.match(
        /window\.queueFair\.settings\s*=\s*({[\s\S]*?});\s*window\.queueFair\.gotSettings/
      );

      if (!match) {
        log('Could not find queue settings in content');
        return [];
      }

      const jsonStr = match[1];
      let settings;

      try {
        settings = JSON.parse(jsonStr);
      } catch (parseError) {
        settings = eval('(' + jsonStr + ')');
      }

      if (settings && settings.queues && Array.isArray(settings.queues)) {
        log('Parsed queues count:', settings.queues.length);
        return settings.queues;
      }

      return [];
    } catch (error) {
      log('Parse error:', error.message);
      setStatusMessage(`Parse error: ${error.message}`);
      return [];
    }
  };

  // Detect changes
  const detectChanges = (newQueues, previousQueues) => {
    const changes = [];

    if (!previousQueues || previousQueues.length === 0) {
      return {
        changes: [],
        summary: `Initial sync: ${newQueues.length} queues loaded`,
      };
    }

    const newMap = new Map(newQueues.map((q) => [q.name, q]));
    const oldMap = new Map(previousQueues.map((q) => [q.name, q]));

    // Added queues
    newQueues.forEach((newQueue) => {
      if (!oldMap.has(newQueue.name)) {
        changes.push({
          type: 'added',
          queue: newQueue.displayName,
          name: newQueue.name,
          timestamp: new Date().toISOString(),
        });
      }
    });

    // Removed queues
    previousQueues.forEach((oldQueue) => {
      if (!newMap.has(oldQueue.name)) {
        changes.push({
          type: 'removed',
          queue: oldQueue.displayName,
          name: oldQueue.name,
          timestamp: new Date().toISOString(),
        });
      }
    });

    // Modified queues
    newQueues.forEach((newQueue) => {
      const oldQueue = oldMap.get(newQueue.name);
      if (oldQueue) {
        const modifications = [];
        const fieldsToCheck = [
          'displayName',
          'mode',
          'passedLifetimeMinutes',
          'queueServer',
          'adapterServer',
        ];

        fieldsToCheck.forEach((field) => {
          if (newQueue[field] !== oldQueue[field]) {
            modifications.push({
              field,
              oldValue: oldQueue[field],
              newValue: newQueue[field],
            });
          }
        });

        if (modifications.length > 0) {
          changes.push({
            type: 'modified',
            queue: newQueue.displayName,
            name: newQueue.name,
            modifications,
            timestamp: new Date().toISOString(),
          });
        }
      }
    });

    log('Changes detected:', changes.length);
    const summary =
      changes.length > 0
        ? `${changes.length} change(s) detected`
        : 'No changes detected';

    return { changes, summary };
  };

  // Send Telegram alert
  const sendTelegramAlert = async (message) => {
    const config = getActiveConfig();

    if (!config.botToken || !config.chatId) {
      log('Telegram credentials not configured');
      return false;
    }

    if (!ENV_ENABLE_ALERTS) {
      log('Telegram alerts disabled via env');
      return false;
    }

    try {
      log('Sending Telegram alert');

      const response = await fetch(
        `https://api.telegram.org/bot${config.botToken}/sendMessage`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            chat_id: config.chatId,
            text: message,
            parse_mode: 'HTML',
          }),
        }
      );

      const data = await response.json();

      if (data.ok) {
        log('Telegram alert sent successfully');
        return true;
      } else {
        log('Telegram error:', data.description);
        return false;
      }
    } catch (error) {
      log('Telegram fetch error:', error.message);
      return false;
    }
  };

  // Format alert message
  const formatAlertMessage = (changes) => {
    let message = '🔔 <b>Queue Fair Settings Change!</b>\n\n';
    message += `⏰ ${new Date().toLocaleString()}\n`;
    message += `📊 Total changes: ${changes.length}\n\n`;

    changes.forEach((change, idx) => {
      if (change.type === 'added') {
        message += `${idx + 1}. ✅ <b>Added:</b> ${change.queue}\n`;
      } else if (change.type === 'removed') {
        message += `${idx + 1}. ❌ <b>Removed:</b> ${change.queue}\n`;
      } else if (change.type === 'modified') {
        message += `${idx + 1}. 📝 <b>Modified:</b> ${change.queue}\n`;
        change.modifications.slice(0, 3).forEach((mod) => {
          message += `   • ${mod.field}: "${mod.oldValue}" → "${mod.newValue}"\n`;
        });
      }
    });

    return message;
  };

  // Check for changes
  const checkForChanges = async () => {
    try {
      setStatus('loading');
      setStatusMessage('Checking for changes...');
      requestCountRef.current += 1;

      const config = getActiveConfig();
      log(`Check #${requestCountRef.current} starting`);

      const content = await fetchWithCacheBust(config.fileUrl);
      const newQueues = parseQueueSettings(content);

      setQueues(newQueues);
      setLastChecked(new Date());
      setStatus('success');
      setStatusMessage(
        `Check #${requestCountRef.current}: ${newQueues.length} queues found`
      );

      const { changes, summary } = detectChanges(
        newQueues,
        previousDataRef.current
      );

      if (changes.length > 0) {
        const alert = {
          id: Date.now(),
          summary,
          changes,
          timestamp: new Date(),
          seen: false,
          changeCount: changes.length,
        };

        setAlerts((prev) => [alert, ...prev].slice(0, 50));

        const message = formatAlertMessage(changes);
        const sent = await sendTelegramAlert(message);

        if (sent) {
          log('✅ Telegram alert sent');
        }
      }

      previousDataRef.current = JSON.parse(JSON.stringify(newQueues));

      setTimeout(() => {
        if (isMonitoring) setStatus('idle');
      }, 3000);
    } catch (error) {
      log('Check failed:', error.message);
      setStatus('error');
      setStatusMessage(`Error: ${error.message}`);

      const alert = {
        id: Date.now(),
        summary: `Fetch failed: ${error.message}`,
        changes: [],
        timestamp: new Date(),
        seen: false,
        error: true,
      };
      setAlerts((prev) => [alert, ...prev].slice(0, 50));

      setTimeout(() => {
        if (isMonitoring) setStatus('idle');
      }, 5000);
    }
  };

  // Start monitoring
  const startMonitoring = () => {
    if (!fileUrl) {
      alert('Please set a file URL first!');
      return;
    }

    log('Starting monitoring');
    setIsMonitoring(true);
    setStatus('idle');
    requestCountRef.current = 0;

    checkForChanges();

    intervalRef.current = setInterval(() => {
      checkForChanges();
    }, checkInterval * 1000);
  };

  // Stop monitoring
  const stopMonitoring = () => {
    log('Stopping monitoring');
    setIsMonitoring(false);
    if (intervalRef.current) {
      clearInterval(intervalRef.current);
      intervalRef.current = null;
    }
    setStatus('idle');
    requestCountRef.current = 0;
  };

  // Save configuration
  const saveConfig = () => {
    localStorage.setItem('telegramBotToken', telegramBotToken);
    localStorage.setItem('telegramChatId', telegramChatId);
    localStorage.setItem('fileUrl', fileUrl);
    localStorage.setItem('useEnvVars', useEnvVars);
    log('Configuration saved to localStorage');
    alert('Configuration saved!');
  };

  // Use environment variables
  const useEnvironmentVars = () => {
    const config = getActiveConfig();
    setTelegramBotToken(ENV_BOT_TOKEN);
    setTelegramChatId(ENV_CHAT_ID);
    setFileUrl(ENV_QUEUE_FAIR_URL);
    setUseEnvVars(true);
    localStorage.setItem('useEnvVars', 'true');
    log('Using environment variables');
    alert('Environment variables loaded!');
  };

  // Manual check
  const manualCheck = () => {
    if (isMonitoring) {
      checkForChanges();
    } else {
      alert('Start monitoring first!');
    }
  };

  // Cleanup
  useEffect(() => {
    return () => {
      if (intervalRef.current) {
        clearInterval(intervalRef.current);
      }
    };
  }, []);

  // Update interval
  useEffect(() => {
    if (isMonitoring && intervalRef.current) {
      clearInterval(intervalRef.current);
      intervalRef.current = setInterval(() => {
        checkForChanges();
      }, checkInterval * 1000);
    }
  }, [checkInterval, isMonitoring]);

  return (
    <div className="qf-container">
      <div className="qf-background-grid" />

      <div className="qf-relative">
        {/* Header */}
        <div className="qf-header">
          <div className="qf-header-content">
            <div className="qf-header-left">
              <div className="qf-header-icon">
                <Bell size={24} />
              </div>
              <div>
                <h1 className="qf-title">Queue Fair Monitor</h1>
                <p className="qf-subtitle">Real-time settings tracking</p>
              </div>
            </div>

            <div className="qf-header-right">
              <button
                onClick={() => setShowEnvInfo(!showEnvInfo)}
                className="qf-settings-btn"
                title="Environment Info"
              >
                ⚙️
              </button>
              <button
                onClick={() => setShowConfig(!showConfig)}
                className="qf-settings-btn"
                title="Settings"
              >
                <Settings size={20} />
              </button>
            </div>
          </div>
        </div>

        {/* Environment Info Panel */}
        {showEnvInfo && (
          <div className="qf-config-panel">
            <div className="qf-config-grid">
              <h3
                style={{
                  gridColumn: '1 / -1',
                  color: '#fff',
                  marginBottom: '16px',
                }}
              >
                Environment Variables Status
              </h3>

              <div>
                <label className="qf-label">Queue Fair URL</label>
                <div className="qf-env-display">
                  {ENV_QUEUE_FAIR_URL ? (
                    <>
                      <span>{ENV_QUEUE_FAIR_URL.substring(0, 40)}...</span>
                      <button
                        onClick={() =>
                          copyToClipboard(ENV_QUEUE_FAIR_URL, 'url')
                        }
                        className="qf-copy-btn"
                      >
                        {copiedField === 'url' ? (
                          <Check size={14} />
                        ) : (
                          <Copy size={14} />
                        )}
                      </button>
                    </>
                  ) : (
                    <span style={{ color: '#f87171' }}>Not configured</span>
                  )}
                </div>
              </div>

              <div>
                <label className="qf-label">Bot Token</label>
                <div className="qf-env-display">
                  {ENV_BOT_TOKEN ? (
                    <>
                      <span>{ENV_BOT_TOKEN.substring(0, 20)}...</span>
                      <button
                        onClick={() => copyToClipboard(ENV_BOT_TOKEN, 'token')}
                        className="qf-copy-btn"
                      >
                        {copiedField === 'token' ? (
                          <Check size={14} />
                        ) : (
                          <Copy size={14} />
                        )}
                      </button>
                    </>
                  ) : (
                    <span style={{ color: '#f87171' }}>Not configured</span>
                  )}
                </div>
              </div>

              <div>
                <label className="qf-label">Chat ID</label>
                <div className="qf-env-display">
                  {ENV_CHAT_ID ? (
                    <>
                      <span>***{ENV_CHAT_ID.toString().slice(-3)}</span>
                      <button
                        onClick={() => copyToClipboard(ENV_CHAT_ID, 'chat')}
                        className="qf-copy-btn"
                      >
                        {copiedField === 'chat' ? (
                          <Check size={14} />
                        ) : (
                          <Copy size={14} />
                        )}
                      </button>
                    </>
                  ) : (
                    <span style={{ color: '#f87171' }}>Not configured</span>
                  )}
                </div>
              </div>

              <button
                onClick={() => setShowEnvInfo(false)}
                className="qf-save-btn qf-col-span"
              >
                Close
              </button>
            </div>
          </div>
        )}

        {/* Configuration Panel */}
        {showConfig && (
          <div className="qf-config-panel">
            <div className="qf-config-grid">
              <h3
                style={{
                  gridColumn: '1 / -1',
                  color: '#fff',
                  marginBottom: '16px',
                }}
              >
                Configuration
              </h3>

              <div className="qf-col-span">
                <label
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '8px',
                    color: '#cbd5e1',
                  }}
                >
                  <input
                    type="checkbox"
                    checked={useEnvVars && (ENV_BOT_TOKEN || ENV_CHAT_ID)}
                    onChange={(e) => {
                      if (e.target.checked) {
                        useEnvironmentVars();
                      } else {
                        setUseEnvVars(false);
                        localStorage.setItem('useEnvVars', 'false');
                      }
                    }}
                    disabled={!ENV_BOT_TOKEN && !ENV_CHAT_ID}
                  />
                  Use Environment Variables
                </label>
                <small
                  style={{
                    color: '#64748b',
                    display: 'block',
                    marginTop: '4px',
                  }}
                >
                  {ENV_BOT_TOKEN || ENV_CHAT_ID
                    ? '✓ Environment variables are available'
                    : '✗ No environment variables configured'}
                </small>
              </div>

              {(!useEnvVars || !ENV_BOT_TOKEN) && (
                <>
                  <div>
                    <label className="qf-label">Telegram Bot Token</label>
                    <input
                      type="password"
                      value={telegramBotToken}
                      onChange={(e) => setTelegramBotToken(e.target.value)}
                      placeholder="xxx:yyy"
                      className="qf-input"
                    />
                    <small
                      style={{
                        color: '#64748b',
                        marginTop: '4px',
                        display: 'block',
                      }}
                    >
                      Get from @BotFather on Telegram
                    </small>
                  </div>
                </>
              )}

              {(!useEnvVars || !ENV_CHAT_ID) && (
                <>
                  <div>
                    <label className="qf-label">Telegram Chat ID</label>
                    <input
                      type="text"
                      value={telegramChatId}
                      onChange={(e) => setTelegramChatId(e.target.value)}
                      placeholder="123456789"
                      className="qf-input"
                    />
                    <small
                      style={{
                        color: '#64748b',
                        marginTop: '4px',
                        display: 'block',
                      }}
                    >
                      Get from @userinfobot on Telegram
                    </small>
                  </div>
                </>
              )}

              <div className="qf-col-span">
                <label className="qf-label">File URL</label>
                <input
                  type="text"
                  value={fileUrl}
                  onChange={(e) => setFileUrl(e.target.value)}
                  className="qf-input"
                  placeholder="https://files.queue-fair.net/..."
                />
                <small
                  style={{
                    color: '#64748b',
                    marginTop: '4px',
                    display: 'block',
                  }}
                >
                  Queue Fair settings file URL
                </small>
              </div>

              <button onClick={saveConfig} className="qf-save-btn qf-col-span">
                Save Configuration
              </button>

              {(ENV_BOT_TOKEN || ENV_CHAT_ID) && (
                <button
                  onClick={useEnvironmentVars}
                  className="qf-save-btn qf-col-span"
                  style={{ background: '#3b82f6' }}
                >
                  Load from Environment
                </button>
              )}
            </div>
          </div>
        )}

        {/* Main Content */}
        <div className="qf-main">
          {/* Control Panel */}
          <div className="qf-control-panel">
            <div className="qf-control-content">
              <div className="qf-control-left">
                <div className="qf-status-indicator">
                  <div
                    className={`qf-status-dot ${
                      isMonitoring ? 'qf-pulse' : ''
                    }`}
                    style={{
                      backgroundColor: isMonitoring
                        ? '#22c55e'
                        : status === 'error'
                        ? '#ef4444'
                        : status === 'loading'
                        ? '#f59e0b'
                        : '#4b5563',
                    }}
                  />
                  <span className="qf-status-text">
                    {isMonitoring ? 'Monitoring Active' : 'Monitoring Inactive'}
                    {status === 'loading' && ' (Checking...)'}
                    {status === 'error' && ' (Error)'}
                  </span>
                </div>
                <div
                  style={{
                    marginTop: '8px',
                    fontSize: '11px',
                    color: '#64748b',
                  }}
                >
                  {statusMessage}
                </div>
                {lastChecked && (
                  <div className="qf-last-checked">
                    <Clock size={16} />
                    Last checked: {lastChecked.toLocaleTimeString()}
                  </div>
                )}
              </div>

              <div className="qf-control-buttons">
                <div className="qf-interval-select">
                  <label>Check every:</label>
                  <select
                    value={checkInterval}
                    onChange={(e) => setCheckInterval(parseInt(e.target.value))}
                    disabled={isMonitoring}
                    className="qf-select"
                  >
                    <option value={30}>30s</option>
                    <option value={60}>1m</option>
                    <option value={300}>5m</option>
                    <option value={600}>10m</option>
                    <option value={1800}>30m</option>
                  </select>
                </div>

                <button
                  onClick={isMonitoring ? stopMonitoring : startMonitoring}
                  className={`qf-btn-main ${
                    isMonitoring ? 'qf-btn-stop' : 'qf-btn-start'
                  }`}
                >
                  {isMonitoring ? (
                    <>
                      <Pause size={16} /> Stop
                    </>
                  ) : (
                    <>
                      <Play size={16} /> Start
                    </>
                  )}
                </button>

                <button
                  onClick={manualCheck}
                  className="qf-btn-check"
                  disabled={!isMonitoring}
                >
                  <RefreshCw size={16} /> Check Now
                </button>
              </div>
            </div>
          </div>

          {/* Stats Grid */}
          <div className="qf-stats-grid">
            <div className="qf-stat-card">
              <div className="qf-stat-content">
                <div>
                  <p className="qf-stat-label">Total Queues</p>
                  <p className="qf-stat-value">{queues.length}</p>
                </div>
                <CheckCircle
                  size={32}
                  style={{ color: '#22c55e', opacity: 0.6 }}
                />
              </div>
            </div>

            <div className="qf-stat-card">
              <div className="qf-stat-content">
                <div>
                  <p className="qf-stat-label">Total Alerts</p>
                  <p className="qf-stat-value">{alerts.length}</p>
                </div>
                <AlertCircle
                  size={32}
                  style={{ color: '#eab308', opacity: 0.6 }}
                />
              </div>
            </div>

            <div className="qf-stat-card">
              <div className="qf-stat-content">
                <div>
                  <p className="qf-stat-label">Config Source</p>
                  <p className="qf-stat-value">
                    {getActiveConfig().isUsingEnv ? 'Env' : 'Local'}
                  </p>
                </div>
                <Bell size={32} style={{ color: '#06b6d4', opacity: 0.6 }} />
              </div>
            </div>
          </div>

          {/* Alerts Section */}
          <div className="qf-content-grid">
            {/* Recent Alerts */}
            <div className="qf-alerts-section">
              <h2 className="qf-section-title">
                <AlertCircle size={20} style={{ color: '#eab308' }} />
                Recent Alerts
              </h2>
              <div className="qf-alerts-list">
                {alerts.length === 0 ? (
                  <div className="qf-empty-state">
                    <p>No alerts yet - Start monitoring to see changes</p>
                  </div>
                ) : (
                  alerts.map((alert) => (
                    <div
                      key={alert.id}
                      className={`qf-alert-card ${
                        alert.error ? 'qf-alert-error' : ''
                      }`}
                    >
                      <div className="qf-alert-header">
                        <p className="qf-alert-title">{alert.summary}</p>
                        <span className="qf-alert-time">
                          {alert.timestamp.toLocaleTimeString()}
                        </span>
                      </div>
                      {alert.changes.length > 0 && (
                        <ul className="qf-alert-items">
                          {alert.changes.slice(0, 3).map((change, idx) => (
                            <li key={idx} className="qf-alert-item">
                              <span
                                className="qf-alert-dot"
                                style={{
                                  backgroundColor:
                                    change.type === 'added'
                                      ? '#22c55e'
                                      : change.type === 'removed'
                                      ? '#ef4444'
                                      : '#3b82f6',
                                }}
                              />
                              <span>
                                {change.type === 'added' && '✅ Added: '}
                                {change.type === 'removed' && '❌ Removed: '}
                                {change.type === 'modified' && '📝 Modified: '}
                                {change.queue}
                              </span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* Queue List */}
            <div className="qf-queues-section">
              <h2 className="qf-section-title">
                <CheckCircle size={20} style={{ color: '#22c55e' }} />
                Active Queues ({queues.length})
              </h2>
              <div className="qf-queues-list">
                {queues.length === 0 ? (
                  <div className="qf-empty-state">
                    <p>No queues loaded - Start monitoring to load data</p>
                  </div>
                ) : (
                  queues.map((queue) => (
                    <div key={queue.name} className="qf-queue-card">
                      <div className="qf-queue-header">
                        <p className="qf-queue-name">{queue.displayName}</p>
                      </div>
                      <div className="qf-queue-info">
                        <span
                          className={`qf-queue-badge ${
                            queue.mode === 'Queue'
                              ? 'qf-badge-blue'
                              : queue.mode === 'Demo'
                              ? 'qf-badge-purple'
                              : 'qf-badge-amber'
                          }`}
                        >
                          {queue.mode}
                        </span>
                        <span className="qf-queue-lifetime">
                          {queue.passedLifetimeMinutes}m lifetime
                        </span>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export default QueueFairMonitor;
