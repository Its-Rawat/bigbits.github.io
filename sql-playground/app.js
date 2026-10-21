/**
 * SQL Playground Client-Side Engine & Application Logic
 * Powered by sql.js (WebAssembly SQLite with MySQL Function Emulation Layer)
 */

let SQL = null;
let db = null;
let currentDbName = 'employees.db';
let allQuestions = [];
let queryHistory = [];
let currentResults = null;
let currentPage = 1;
const pageSize = 50;

// Initialize when DOM is ready
document.addEventListener('DOMContentLoaded', async () => {
  initUI();
  await initSqlEngine();
  await loadDatabase(currentDbName);
  await loadQuestions();
});

// UI Event Bindings
function initUI() {
  // Tabs
  const tabSchema = document.getElementById('tabSchema');
  const tabQuestions = document.getElementById('tabQuestions');
  const tabHistory = document.getElementById('tabHistory');
  const paneSchema = document.getElementById('paneSchema');
  const paneQuestions = document.getElementById('paneQuestions');
  const paneHistory = document.getElementById('paneHistory');

  tabSchema.addEventListener('click', () => switchTab(tabSchema, paneSchema));
  tabQuestions.addEventListener('click', () => switchTab(tabQuestions, paneQuestions));
  tabHistory.addEventListener('click', () => switchTab(tabHistory, paneHistory));

  // Run Query
  document.getElementById('runQueryBtn').addEventListener('click', executeQuery);
  document.getElementById('sqlInput').addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      executeQuery();
    }
  });

  // Clear
  document.getElementById('clearEditorBtn').addEventListener('click', () => {
    document.getElementById('sqlInput').value = '';
    document.getElementById('sqlInput').focus();
  });

  // Copy SQL
  document.getElementById('copySqlBtn').addEventListener('click', () => {
    const sql = document.getElementById('sqlInput').value;
    navigator.clipboard.writeText(sql).then(() => {
      showToast('SQL copied to clipboard!');
    });
  });

  // Format SQL
  document.getElementById('formatSqlBtn').addEventListener('click', formatSQL);

  // Export CSV
  document.getElementById('exportCsvBtn').addEventListener('click', exportToCSV);

  // Database switch
  document.getElementById('datasetSelect').addEventListener('change', async (e) => {
    currentDbName = e.target.value;
    await loadDatabase(currentDbName);
  });

  // Snippets menu
  const snippetsBtn = document.querySelector('.dropdown-toggle');
  const snippetsMenu = document.getElementById('snippetsMenu');
  snippetsBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    snippetsMenu.classList.toggle('open');
  });

  document.addEventListener('click', () => {
    snippetsMenu.classList.remove('open');
  });

  snippetsMenu.querySelectorAll('a').forEach(item => {
    item.addEventListener('click', (e) => {
      e.preventDefault();
      const snippet = item.getAttribute('data-snippet').replace(/\\n/g, '\n');
      document.getElementById('sqlInput').value = snippet;
      snippetsMenu.classList.remove('open');
      executeQuery();
    });
  });

  // Questions Filters
  document.getElementById('categorySelect').addEventListener('change', filterQuestions);
  document.getElementById('questionSearch').addEventListener('input', filterQuestions);

  // Schema Search
  document.getElementById('schemaSearch').addEventListener('input', filterSchema);

  // History Clear
  document.getElementById('clearHistoryBtn').addEventListener('click', () => {
    queryHistory = [];
    renderHistory();
  });

  // Pagination Controls
  document.getElementById('prevPageBtn').addEventListener('click', () => {
    if (currentPage > 1) {
      currentPage--;
      renderResultsPage();
    }
  });

  document.getElementById('nextPageBtn').addEventListener('click', () => {
    if (currentResults && (currentPage * pageSize < currentResults.values.length)) {
      currentPage++;
      renderResultsPage();
    }
  });
}

function switchTab(btn, pane) {
  document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
  document.querySelectorAll('.tab-pane').forEach(p => p.classList.remove('active'));
  btn.classList.add('active');
  pane.classList.add('active');
}

// Initialize WebAssembly SQL Engine
async function initSqlEngine() {
  const statusBadge = document.getElementById('engineStatus');
  const statusText = document.getElementById('engineStatusText');

  try {
    statusText.innerText = 'Initializing WebAssembly Engine...';
    SQL = await initSqlJs({
      locateFile: file => file
    });
    statusBadge.classList.remove('loading');
    statusBadge.classList.add('ready');
    statusText.innerText = 'WASM SQL Engine Ready';
  } catch (err) {
    console.error('Failed to init SQL.js:', err);
    statusBadge.className = 'engine-badge';
    statusBadge.style.color = '#f43f5e';
    statusText.innerText = 'Failed to load WASM engine';
  }
}

// Load Precompiled SQLite Database
async function loadDatabase(dbFileName) {
  const statusText = document.getElementById('engineStatusText');
  statusText.innerText = `Loading ${dbFileName}...`;

  try {
    const res = await fetch(dbFileName);
    if (!res.ok) throw new Error(`HTTP ${res.status} fetching ${dbFileName}`);
    const uInt8Array = new Uint8Array(await res.arrayBuffer());
    
    if (db) db.close();
    db = new SQL.Database(uInt8Array);
    
    // Register MySQL Compatibility Functions
    registerMySQLFunctions(db);

    statusText.innerText = `${dbFileName} Active (${(uInt8Array.length / 1024).toFixed(0)} KB)`;
    renderSchemaExplorer();
  } catch (err) {
    console.error('Error loading DB file:', err);
    statusText.innerText = `Error loading ${dbFileName}`;
  }
}

// MySQL Functions Emulation for SQLite
function registerMySQLFunctions(database) {
  function defFunc(name, arity, fn) {
    Object.defineProperty(fn, 'length', { value: arity });
    database.create_function(name, fn);
  }

  // CONCAT (variadic: -1)
  defFunc("CONCAT", -1, (...args) => args.map(a => a === null || a === undefined ? '' : String(a)).join(""));
  
  // CONCAT_WS (variadic: -1)
  defFunc("CONCAT_WS", -1, (sep, ...args) => args.map(a => a === null || a === undefined ? '' : String(a)).join(sep || ''));
  
  // YEAR, MONTH, DAY
  defFunc("YEAR", 1, (d) => d ? parseInt(String(d).substring(0, 4)) : null);
  defFunc("MONTH", 1, (d) => d ? parseInt(String(d).substring(5, 7)) : null);
  defFunc("DAY", 1, (d) => d ? parseInt(String(d).substring(8, 10)) : null);
  
  // DAYNAME
  defFunc("DAYNAME", 1, (d) => {
    if (!d) return null;
    const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    return days[new Date(d).getDay()];
  });

  // CURDATE, NOW
  defFunc("CURDATE", 0, () => new Date().toISOString().substring(0, 10));
  defFunc("NOW", 0, () => new Date().toISOString().replace('T', ' ').substring(0, 19));

  // DATEDIFF (MySQL order: d1 - d2)
  defFunc("DATEDIFF", 2, (d1, d2) => {
    if (!d1 || !d2) return null;
    const diff = new Date(d1) - new Date(d2);
    return Math.round(diff / 86400000);
  });

  // TIMESTAMPDIFF(unit, d1, d2) -> d2 - d1 in units
  defFunc("TIMESTAMPDIFF", 3, (unit, d1, d2) => {
    if (!d1 || !d2) return null;
    const dt1 = new Date(d1);
    const dt2 = new Date(d2);
    const u = String(unit || '').toUpperCase();
    if (u === 'YEAR') {
      let age = dt2.getFullYear() - dt1.getFullYear();
      const m = dt2.getMonth() - dt1.getMonth();
      if (m < 0 || (m === 0 && dt2.getDate() < dt1.getDate())) age--;
      return age;
    }
    if (u === 'MONTH') {
      return (dt2.getFullYear() - dt1.getFullYear()) * 12 + (dt2.getMonth() - dt1.getMonth());
    }
    return Math.round((dt2 - dt1) / 86400000);
  });

  // DATE_FORMAT
  defFunc("DATE_FORMAT", 2, (d, fmt) => {
    if (!d) return null;
    const dt = new Date(d);
    const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
    let res = fmt || '%Y-%m-%d';
    res = res.replace('%Y', dt.getFullYear());
    res = res.replace('%b', months[dt.getMonth()]);
    res = res.replace('%m', String(dt.getMonth() + 1).padStart(2, '0'));
    res = res.replace('%d', String(dt.getDate()).padStart(2, '0'));
    res = res.replace('%H', String(dt.getHours()).padStart(2, '0'));
    res = res.replace('%i', String(dt.getMinutes()).padStart(2, '0'));
    res = res.replace('%s', String(dt.getSeconds()).padStart(2, '0'));
    return res;
  });

  // CHAR_LENGTH / LENGTH
  defFunc("CHAR_LENGTH", 1, (s) => (s !== null && s !== undefined) ? String(s).length : 0);

  // IF(cond, t, f)
  defFunc("IF", 3, (cond, t, f) => cond ? t : f);

  // MOD
  defFunc("MOD", 2, (a, b) => a % b);

  // LAST_DAY
  defFunc("LAST_DAY", 1, (d) => {
    if (!d) return null;
    const dt = new Date(d);
    const lastDay = new Date(dt.getFullYear(), dt.getMonth() + 1, 0);
    return lastDay.toISOString().substring(0, 10);
  });
}

// Render Schema Explorer in Left Sidebar
function renderSchemaExplorer() {
  const container = document.getElementById('tablesContainer');
  container.innerHTML = '';

  if (!db) return;

  try {
    const res = db.exec("SELECT name FROM sqlite_master WHERE type IN ('table', 'view') AND name NOT LIKE 'sqlite_%' ORDER BY name ASC;");
    if (!res.length || !res[0].values.length) {
      container.innerHTML = '<div class="empty-hint">No tables found.</div>';
      return;
    }

    const tables = res[0].values.map(r => r[0]);

    tables.forEach(tableName => {
      // Row count
      let rowCount = 0;
      try {
        const cRes = db.exec(`SELECT COUNT(*) FROM \"${tableName}\";`);
        if (cRes.length) rowCount = cRes[0].values[0][0];
      } catch (e) {}

      // Columns
      let columns = [];
      try {
        const pRes = db.exec(`PRAGMA table_info(\"${tableName}\");`);
        if (pRes.length) {
          columns = pRes[0].values.map(col => ({
            cid: col[0],
            name: col[1],
            type: col[2],
            pk: col[5]
          }));
        }
      } catch (e) {}

      const card = document.createElement('div');
      card.className = 'table-card';
      card.setAttribute('data-table', tableName.toLowerCase());

      card.innerHTML = `
        <div class="table-card-header">
          <div class="table-name">
            <span style="color:#38bdf8;">📋</span> ${tableName}
          </div>
          <span class="table-count-badge">${rowCount.toLocaleString()} rows</span>
        </div>
        <div class="table-columns-details">
          <div class="col-list">
            ${columns.map(c => `
              <div class="col-item">
                <span>
                  <span class="col-name">${c.name}</span>
                  ${c.pk ? '<span class="col-pk">PK</span>' : ''}
                </span>
                <span class="col-type">${c.type || 'TEXT'}</span>
              </div>
            `).join('')}
          </div>
          <button class="table-preview-btn" onclick="previewTable('${tableName}')">
            Quick Preview (10 rows)
          </button>
        </div>
      `;

      card.querySelector('.table-card-header').addEventListener('click', () => {
        card.querySelector('.table-columns-details').classList.toggle('open');
      });

      container.appendChild(card);
    });
  } catch (err) {
    console.error('Error rendering schema:', err);
    container.innerHTML = `<div class="query-error-box">${err.message}</div>`;
  }
}

// Quick Preview Table
window.previewTable = function(tableName) {
  const query = `SELECT * FROM ${tableName} LIMIT 10;`;
  document.getElementById('sqlInput').value = query;
  executeQuery();
};

// Filter Schema Explorer
function filterSchema() {
  const term = document.getElementById('schemaSearch').value.toLowerCase();
  document.querySelectorAll('.table-card').forEach(card => {
    const tName = card.getAttribute('data-table');
    const cols = card.innerText.toLowerCase();
    if (tName.includes(term) || cols.includes(term)) {
      card.style.display = 'block';
    } else {
      card.style.display = 'none';
    }
  });
}

// Load and Render 100 Questions
async function loadQuestions() {
  try {
    const res = await fetch('questions.json');
    if (!res.ok) throw new Error('Could not load questions.json');
    allQuestions = await res.json();
    renderQuestionsList(allQuestions);
  } catch (err) {
    console.error('Error loading questions:', err);
    document.getElementById('questionsContainer').innerHTML = `
      <div class="empty-hint">Could not load 100 questions.</div>
    `;
  }
}

function renderQuestionsList(questions) {
  const container = document.getElementById('questionsContainer');
  container.innerHTML = '';

  if (!questions.length) {
    container.innerHTML = '<div class="empty-hint">No questions match your filter.</div>';
    return;
  }

  questions.forEach(q => {
    const item = document.createElement('div');
    item.className = 'question-item';

    item.innerHTML = `
      <div class="q-top">
        <span class="q-num">Q${q.id}</span>
        <span class="q-category-tag">${q.category.split(':')[0]}</span>
      </div>
      <div class="q-title">${q.title}</div>
      <div class="q-details">
        <div class="q-problem">${q.problem}</div>
        <div class="q-concepts"><strong>Tested:</strong> ${q.concepts}</div>
        <div class="q-actions">
          <button class="q-btn q-btn-run" onclick="runQuestion(${q.id})">▶ Run Solution</button>
          <button class="q-btn q-btn-load" onclick="loadQuestionSQL(${q.id})">📝 Load in Editor</button>
        </div>
      </div>
    `;

    item.addEventListener('click', (e) => {
      if (e.target.tagName === 'BUTTON') return;
      item.querySelector('.q-details').classList.toggle('open');
    });

    container.appendChild(item);
  });
}

window.loadQuestionSQL = function(qId) {
  const q = allQuestions.find(item => item.id === qId);
  if (q) {
    document.getElementById('sqlInput').value = q.sql;
    document.getElementById('sqlInput').focus();
    showToast(`Loaded Question ${qId} into editor!`);
  }
};

window.runQuestion = function(qId) {
  loadQuestionSQL(qId);
  executeQuery();
};

function filterQuestions() {
  const cat = document.getElementById('categorySelect').value;
  const term = document.getElementById('questionSearch').value.toLowerCase();

  const filtered = allQuestions.filter(q => {
    const matchesCat = (cat === 'ALL') || q.category.includes(cat);
    const matchesTerm = !term || 
      q.title.toLowerCase().includes(term) || 
      q.problem.toLowerCase().includes(term) || 
      q.concepts.toLowerCase().includes(term);
    return matchesCat && matchesTerm;
  });

  renderQuestionsList(filtered);
}

// Execute Query with Safety Guard
function executeQuery() {
  const rawSql = document.getElementById('sqlInput').value.trim();
  const warningBanner = document.getElementById('safetyWarning');
  const resContainer = document.getElementById('resultsContainer');
  const statusBadge = document.getElementById('resStatusBadge');
  const rowsBadge = document.getElementById('resRowsBadge');
  const timeBadge = document.getElementById('resTimeBadge');
  const exportBtn = document.getElementById('exportCsvBtn');

  warningBanner.style.display = 'none';

  if (!rawSql) {
    showToast('Please type a SQL query first.');
    return;
  }

  if (!db) {
    alert('Database engine is not ready yet. Please wait a moment.');
    return;
  }

  // Safety Check: Enforce SELECT queries only (as requested by user)
  const cleanSql = rawSql.replace(/--.*?\n/g, '').replace(/\/\*.*?\*\//gs, '').trim().toUpperCase();
  const allowedPrefixes = ['SELECT', 'WITH', 'EXPLAIN', 'PRAGMA', 'DESCRIBE', 'DESC', 'SHOW'];
  const isAllowed = allowedPrefixes.some(prefix => cleanSql.startsWith(prefix));

  if (!isAllowed) {
    warningBanner.style.display = 'flex';
    statusBadge.className = 'meta-pill status-error';
    statusBadge.innerText = 'Blocked';
    rowsBadge.style.display = 'none';
    timeBadge.style.display = 'none';
    exportBtn.disabled = true;

    resContainer.innerHTML = `
      <div class="query-error-box">
        <div class="query-error-title">🔒 Operation Blocked by Safety Policy</div>
        <div>This playground is dedicated to query practice and analysis. Only <strong>SELECT</strong>, <strong>WITH</strong>, and <strong>EXPLAIN</strong> statements are permitted. Destructive modifications (INSERT, UPDATE, DELETE, DROP, ALTER) are disabled.</div>
      </div>
    `;
    return;
  }

  // Add to history
  addToHistory(rawSql);

  // Execute
  const startTime = performance.now();
  try {
    const results = db.exec(rawSql);
    const duration = (performance.now() - startTime).toFixed(1);

    if (!results.length || !results[0].columns.length) {
      statusBadge.className = 'meta-pill status-success';
      statusBadge.innerText = 'Success';
      rowsBadge.style.display = 'inline-block';
      rowsBadge.innerText = '0 rows';
      timeBadge.style.display = 'inline-block';
      timeBadge.innerText = `${duration} ms`;
      exportBtn.disabled = true;
      currentResults = null;

      resContainer.innerHTML = `
        <div class="empty-results-placeholder">
          <div class="empty-title">Query executed successfully</div>
          <p>No rows returned.</p>
        </div>
      `;
      document.getElementById('paginationBar').style.display = 'none';
      return;
    }

    currentResults = results[0];
    currentPage = 1;

    statusBadge.className = 'meta-pill status-success';
    statusBadge.innerText = 'Success';
    rowsBadge.style.display = 'inline-block';
    rowsBadge.innerText = `${currentResults.values.length.toLocaleString()} rows`;
    timeBadge.style.display = 'inline-block';
    timeBadge.innerText = `${duration} ms`;
    exportBtn.disabled = false;

    renderResultsPage();

  } catch (err) {
    const duration = (performance.now() - startTime).toFixed(1);
    statusBadge.className = 'meta-pill status-error';
    statusBadge.innerText = 'Error';
    rowsBadge.style.display = 'none';
    timeBadge.style.display = 'inline-block';
    timeBadge.innerText = `${duration} ms`;
    exportBtn.disabled = true;
    currentResults = null;
    document.getElementById('paginationBar').style.display = 'none';

    resContainer.innerHTML = `
      <div class="query-error-box">
        <div class="query-error-title">SQL Execution Error</div>
        <div>${escapeHtml(err.message)}</div>
      </div>
    `;
  }
}

// Render Results Grid with Pagination
function renderResultsPage() {
  const resContainer = document.getElementById('resultsContainer');
  const paginationBar = document.getElementById('paginationBar');
  const paginationInfo = document.getElementById('paginationInfo');
  const pageIndicator = document.getElementById('currentPageIndicator');
  const prevBtn = document.getElementById('prevPageBtn');
  const nextBtn = document.getElementById('nextPageBtn');

  if (!currentResults) return;

  const totalRows = currentResults.values.length;
  const totalPages = Math.ceil(totalRows / pageSize) || 1;

  if (currentPage > totalPages) currentPage = totalPages;

  const startIdx = (currentPage - 1) * pageSize;
  const endIdx = Math.min(startIdx + pageSize, totalRows);
  const pageRows = currentResults.values.slice(startIdx, endIdx);

  let html = '<table class="data-table"><thead><tr>';
  html += '<th style="width:40px; text-align:center;">#</th>';
  currentResults.columns.forEach(col => {
    html += `<th>${escapeHtml(col)}</th>`;
  });
  html += '</tr></thead><tbody>';

  pageRows.forEach((row, rIdx) => {
    const rowNum = startIdx + rIdx + 1;
    html += `<tr><td style="color:#64748b; text-align:center;">${rowNum}</td>`;
    row.forEach(val => {
      if (val === null || val === undefined) {
        html += '<td><span class="null-badge">NULL</span></td>';
      } else {
        html += `<td>${escapeHtml(String(val))}</td>`;
      }
    });
    html += '</tr>';
  });

  html += '</tbody></table>';
  resContainer.innerHTML = html;

  // Update Pagination Controls
  if (totalRows > pageSize) {
    paginationBar.style.display = 'flex';
    paginationInfo.innerText = `Showing ${startIdx + 1} - ${endIdx} of ${totalRows.toLocaleString()} rows`;
    pageIndicator.innerText = `Page ${currentPage} of ${totalPages}`;
    prevBtn.disabled = (currentPage === 1);
    nextBtn.disabled = (currentPage === totalPages);
  } else {
    paginationBar.style.display = 'none';
  }
}

// Export Results to CSV
function exportToCSV() {
  if (!currentResults || !currentResults.values.length) return;

  const cols = currentResults.columns;
  const rows = currentResults.values;

  let csvContent = "data:text/csv;charset=utf-8,";
  csvContent += cols.map(c => `"${c.replace(/"/g, '""')}"`).join(",") + "\r\n";

  rows.forEach(r => {
    const rowStr = r.map(val => {
      if (val === null || val === undefined) return '""';
      return `"${String(val).replace(/"/g, '""')}"`;
    }).join(",");
    csvContent += rowStr + "\r\n";
  });

  const encodedUri = encodeURI(csvContent);
  const link = document.createElement("a");
  link.setAttribute("href", encodedUri);
  link.setAttribute("download", `query_results_${new Date().toISOString().substring(0,10)}.csv`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

// Query History
function addToHistory(query) {
  if (queryHistory.includes(query)) {
    queryHistory = queryHistory.filter(q => q !== query);
  }
  queryHistory.unshift(query);
  if (queryHistory.length > 25) queryHistory.pop();
  renderHistory();
}

function renderHistory() {
  const container = document.getElementById('historyContainer');
  if (!queryHistory.length) {
    container.innerHTML = '<div class="empty-hint">No queries executed yet.</div>';
    return;
  }

  container.innerHTML = '';
  queryHistory.forEach(q => {
    const el = document.createElement('div');
    el.className = 'history-item';
    el.innerText = q;
    el.addEventListener('click', () => {
      document.getElementById('sqlInput').value = q;
      document.getElementById('sqlInput').focus();
    });
    container.appendChild(el);
  });
}

// Quick SQL Formatter
function formatSQL() {
  const el = document.getElementById('sqlInput');
  let sql = el.value.trim();
  if (!sql) return;

  const keywords = [
    'SELECT', 'FROM', 'WHERE', 'AND', 'OR', 'JOIN', 'INNER JOIN', 'LEFT JOIN', 'RIGHT JOIN', 
    'ON', 'GROUP BY', 'HAVING', 'ORDER BY', 'LIMIT', 'OFFSET', 'UNION', 'UNION ALL', 'WITH'
  ];

  keywords.forEach(kw => {
    const reg = new RegExp(`\\b${kw}\\b`, 'gi');
    sql = sql.replace(reg, kw);
  });

  el.value = sql;
  showToast('Keywords capitalized!');
}

function escapeHtml(str) {
  return str.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function showToast(msg) {
  const toast = document.createElement('div');
  toast.innerText = msg;
  toast.style.cssText = `
    position: fixed;
    bottom: 24px;
    right: 24px;
    background: #0284c7;
    color: white;
    padding: 8px 16px;
    border-radius: 6px;
    font-size: 0.8rem;
    font-weight: bold;
    box-shadow: 0 4px 12px rgba(0,0,0,0.3);
    z-index: 9999;
    animation: fadeIn 0.2s ease;
  `;
  document.body.appendChild(toast);
  setTimeout(() => {
    toast.remove();
  }, 2200);
}
