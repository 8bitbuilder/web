// js/drive-dashboard.js
// ============================================================
// "Student Work" card on the teacher dashboard.
//   - Google account used to share the teacher's Drive folder
//   - Link to the teacher's Drive folder
//   - Exit tickets per lesson (response spreadsheet, view-only)
//   - Every student's notebook per lesson, with status
//
// Works alongside admin.js without changing it. New students
// created from any of the three Add Students tabs are noticed
// automatically (it re-checks every 15 seconds while the page
// is open, and every 5 seconds while copies are being made).
// ============================================================
(function () {
  'use strict';

  var teacherId = null;
  var lessons = [];
  var timer = null;
  var lastPendingIds = '';
  var busy = false;

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function $(id) { return document.getElementById(id); }

  function setMsg(text, type) {
    var el = $('driveMessage');
    if (!el) return;
    if (!text) { el.style.display = 'none'; el.className = 'auth-message'; return; }
    el.textContent = text;
    el.className = 'auth-message ' + (type || 'success');
    el.style.display = 'block';
  }

  // ── Startup ────────────────────────────────────────────────

  function waitForSupabase(fn) {
    if (typeof _supabase !== 'undefined' && _supabase) return fn();
    setTimeout(function () { waitForSupabase(fn); }, 200);
  }

  document.addEventListener('DOMContentLoaded', function () {
    if (!$('driveCard')) return; // card not on this page
    waitForSupabase(init);
  });

  async function init() {
    var s = await _supabase.auth.getSession();
    var session = s.data.session;
    if (!session) return;

    var p = await _supabase.from('profiles').select('role').eq('id', session.user.id).single();
    if (!p.data || p.data.role !== 'teacher') return;

    teacherId = session.user.id;

    $('driveEmailForm').addEventListener('submit', saveShareEmail);
    $('driveRetryBtn').addEventListener('click', retryFailed);
    $('driveRefreshBtn').addEventListener('click', function () { refresh(true); });

    await refresh(true);
  }

  // ── Load + render ──────────────────────────────────────────

  async function refresh(kickIfPending) {
    if (busy) return;
    busy = true;
    try {
      var results = await Promise.all([
        _supabase.from('lesson_templates').select('lesson, title, active').order('lesson'),
        _supabase.from('teacher_drive').select('*').eq('teacher_id', teacherId).maybeSingle(),
        _supabase.from('teacher_forms').select('*').eq('teacher_id', teacherId).order('lesson'),
        _supabase.from('student_notebooks').select('id, student_id, lesson, status, url, last_error').eq('teacher_id', teacherId),
        _supabase.from('profiles').select('id, username, group_name').eq('teacher_id', teacherId).eq('role', 'student').order('username')
      ]);

      var firstError = results.map(function (r) { return r.error; }).filter(Boolean)[0];
      if (firstError) throw firstError;

      lessons = (results[0].data || []).filter(function (l) { return l.active; });
      var drive = results[1].data;
      var forms = results[2].data || [];
      var notebooks = results[3].data || [];
      var students = results[4].data || [];

      renderFolder(drive);
      renderForms(forms);
      renderNotebooks(students, notebooks);

      var pending = notebooks.filter(isWorking).map(function (n) { return 'n' + n.id; })
        .concat(forms.filter(isWorking).map(function (f) { return 'f' + f.id; }));
      var failed = notebooks.filter(isFailed).length + forms.filter(isFailed).length;

      $('driveRetryBtn').style.display = failed ? '' : 'none';
      $('driveStatus').textContent = pending.length
        ? 'Setting up ' + pending.length + ' file' + (pending.length === 1 ? '' : 's') + ' in Google Drive...'
        : (failed ? failed + ' file' + (failed === 1 ? '' : 's') + ' could not be created.' : 'All files are ready.');

      // New pending work appeared (for example, students were just added): ask the server to start now
      var key = pending.sort().join(',');
      if (pending.length && (kickIfPending || key !== lastPendingIds)) kick();
      lastPendingIds = key;

      schedule(pending.length ? 5000 : 15000);
    } catch (err) {
      console.error('[drive-dashboard]', err);
      setMsg('Could not load Student Work: ' + (err.message || err), 'error');
      schedule(30000);
    } finally {
      busy = false;
    }
  }

  function isWorking(row) { return row.status === 'pending' || row.status === 'processing'; }
  function isFailed(row) { return row.status === 'error'; }

  function schedule(ms) {
    clearTimeout(timer);
    timer = setTimeout(function () { refresh(false); }, ms);
  }

  function renderFolder(drive) {
    var link = $('driveFolderLink');
    var info = $('driveShareInfo');
    var input = $('driveShareEmail');

    if (drive && drive.folder_url) {
      link.href = drive.folder_url;
      link.style.display = '';
    } else {
      link.style.display = 'none';
    }

    if (document.activeElement !== input) input.value = (drive && drive.share_email) || '';

    if (!drive || !drive.folder_id) {
      info.textContent = 'Your Drive folder will be created when you add your first student.';
    } else if (drive.share_error) {
      info.textContent = 'Sharing with ' + drive.shared_with + ' failed: ' + drive.share_error;
      info.style.color = '#dc2626';
      return;
    } else {
      info.textContent = 'Shared (view only) with ' + (drive.shared_with || 'no one yet') +
        '. Sign in to Google with this account to open files.';
    }
    info.style.color = '';
  }

  function statusBadge(row) {
    if (!row) return '<span class="drive-badge muted">Not queued</span>';
    if (row.status === 'ready') return '';
    if (row.status === 'error') {
      return '<span class="drive-badge error" title="' + esc(row.last_error) + '">Failed</span>';
    }
    return '<span class="drive-badge working">Preparing</span>';
  }

  function renderForms(forms) {
    var body = $('driveFormsBody');
    if (!forms.length) {
      body.innerHTML = '<tr><td colspan="3" class="drive-empty">Exit tickets are created with your first student.</td></tr>';
      return;
    }
    var byLesson = {};
    forms.forEach(function (f) { byLesson[f.lesson] = f; });

    body.innerHTML = lessons.map(function (l) {
      var f = byLesson[l.lesson];
      var ready = f && f.status === 'ready';
      var responses = ready && f.sheet_url
        ? '<a class="dash-btn small" href="' + esc(f.sheet_url) + '" target="_blank" rel="noopener">Responses</a>'
        : statusBadge(f);
      var formLink = ready && f.responder_url
        ? '<a class="dash-btn small outline" href="' + esc(f.responder_url) + '" target="_blank" rel="noopener">Preview</a>'
        : '';
      var warn = ready && f.last_error
        ? '<div class="drive-warn">' + esc(f.last_error) + '</div>' : '';
      return '<tr><td>' + esc(l.title) + '</td><td>' + formLink + warn + '</td><td>' + responses + '</td></tr>';
    }).join('');
  }

  function renderNotebooks(students, notebooks) {
    var head = $('driveNotebooksHead');
    var body = $('driveNotebooksBody');

    head.innerHTML = '<tr><th class="drive-sticky">Student</th>' +
      lessons.map(function (l) { return '<th>L' + l.lesson + '</th>'; }).join('') + '</tr>';

    if (!students.length) {
      body.innerHTML = '<tr><td colspan="' + (lessons.length + 1) + '" class="drive-empty">No students yet.</td></tr>';
      return;
    }

    var map = {};
    notebooks.forEach(function (n) { map[n.student_id + ':' + n.lesson] = n; });

    body.innerHTML = students.map(function (s) {
      var cells = lessons.map(function (l) {
        var n = map[s.id + ':' + l.lesson];
        if (n && n.status === 'ready' && n.url) {
          return '<td><a class="drive-open" href="' + esc(n.url) + '" target="_blank" rel="noopener">Open</a></td>';
        }
        return '<td>' + statusBadge(n) + '</td>';
      }).join('');
      return '<tr><td class="drive-sticky">' + esc(s.username) +
        '<div class="drive-group">' + esc(s.group_name || 'Default') + '</div></td>' + cells + '</tr>';
    }).join('');
  }

  // ── Actions ────────────────────────────────────────────────

  function kick() {
    _supabase.functions.invoke('provision-drive', { body: { action: 'kick' } })
      .then(function () { refresh(false); })
      .catch(function (err) { console.warn('[drive-dashboard] kick failed (background worker will retry):', err); });
  }

  async function retryFailed() {
    var btn = $('driveRetryBtn');
    btn.disabled = true;
    btn.textContent = 'Retrying...';
    setMsg('');
    try {
      var r = await _supabase.functions.invoke('provision-drive', { body: { action: 'retry' } });
      if (r.error) throw r.error;
      if (r.data && r.data.error) throw new Error(r.data.error);
    } catch (err) {
      setMsg('Retry failed: ' + (err.message || err), 'error');
    }
    btn.disabled = false;
    btn.textContent = 'Retry Failed';
    refresh(false);
  }

  async function saveShareEmail(e) {
    e.preventDefault();
    var btn = $('driveEmailBtn');
    var email = $('driveShareEmail').value.trim();
    btn.disabled = true;
    btn.textContent = 'Saving...';
    setMsg('');
    try {
      var r = await _supabase.functions.invoke('provision-drive', {
        body: { action: 'set_share_email', email: email }
      });
      if (r.error) throw r.error;
      if (r.data && r.data.error) throw new Error(r.data.error);
      var d = r.data.drive || {};
      if (d.share_error) {
        setMsg('Saved, but Google could not share with ' + d.shared_with + ': ' + d.share_error, 'error');
      } else {
        setMsg('Your Drive folder is now shared with ' + d.shared_with + '. Check that inbox for the Google invitation.', 'success');
      }
    } catch (err) {
      setMsg(err.message || String(err), 'error');
    }
    btn.disabled = false;
    btn.textContent = 'Save';
    refresh(false);
  }
})();
