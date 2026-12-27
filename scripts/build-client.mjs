/**
 * Builds `lib/client.js` — lightweight native DeepSeek Harness Desktop/Web
 * Settings UI (`plugins.bundle.config` slot keyed by `dsh-tool-council`).
 *
 * Configures:
 * - Phase 1 Proposal Agents (`proposers`): seat ID + live model route + reasoningEffort
 * - Phase 2 Blind-Review Agents (`reviewers`): mirror proposers OR configure independently
 * - Minimum quorum (`minQuorum`) + Recent Council Runs viewer
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const pkg = JSON.parse(readFileSync(resolve(rootDir, 'package.json'), 'utf8'))
const outFile = resolve(rootDir, 'lib', 'client.js')
mkdirSync(dirname(outFile), { recursive: true })

const clientBundle = `// Native Settings UI client half for ${pkg.name} v0.3.
window.__ModuleLoader__.load({
  id: ${JSON.stringify(pkg.name)},
  factory: (require) => {
    var React = require('react');
    var h = React.createElement;
    var module = { exports: {} };
    var exports = module.exports;

    exports.name = 'tool-council-client';

    var STYLE_ID = 'dsh-tool-council-settings-styles';
    var API_BASE = '/tool-council/api';

    function isZhLocale(ctx) {
      try {
        var loc = ctx && ctx.get && ctx.get('locale');
        var lang = loc && (loc.current || loc.language || loc.preference || (typeof loc.get === 'function' && loc.get()));
        if (typeof lang === 'string') return lang.toLowerCase().startsWith('zh');
      } catch (_e) {}
      if (typeof navigator !== 'undefined' && navigator.language) {
        return navigator.language.toLowerCase().startsWith('zh');
      }
      return true;
    }

    function ensureStyles() {
      if (typeof document === 'undefined') return function () {};
      if (document.getElementById(STYLE_ID)) return function () {};
      var style = document.createElement('style');
      style.id = STYLE_ID;
      style.textContent = [
        '.dsh-council-cfg { display: flex; flex-direction: column; gap: 18px; padding: 18px 20px; border-radius: 14px; border: 0.5px solid var(--dsw-alias-border-l2, rgba(127,127,127,0.22)); background: var(--dsw-alias-bg-layer-1, transparent); color: var(--dsw-alias-label-primary, inherit); font-size: 13px; line-height: 1.5; }',
        '.dsh-council-zone { display: flex; flex-direction: column; gap: 10px; }',
        '.dsh-council-zone + .dsh-council-zone { padding-top: 16px; border-top: 0.5px solid var(--dsw-alias-border-l2, rgba(127,127,127,0.18)); }',
        '.dsh-council-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }',
        '.dsh-council-title { font-size: 13.5px; font-weight: 600; margin: 0; }',
        '.dsh-council-sub { font-size: 12px; color: var(--dsw-alias-label-tertiary, #81858c); margin: 2px 0 0; }',
        '.dsh-council-seat { display: grid; grid-template-columns: 110px 1fr 110px auto; gap: 8px; align-items: center; padding: 8px 10px; border-radius: 10px; border: 0.5px solid var(--dsw-alias-border-l2, rgba(127,127,127,0.2)); background: rgba(127,127,127,0.03); }',
        '@media (max-width: 640px) { .dsh-council-seat { grid-template-columns: 1fr; } }',
        '.dsh-council-field { display: flex; flex-direction: column; gap: 5px; min-width: 0; }',
        '.dsh-council-label { font-size: 12px; font-weight: 500; color: var(--dsw-alias-label-secondary, inherit); }',
        '.dsh-council-input, .dsh-council-select { width: 100%; height: 32px; box-sizing: border-box; padding: 0 9px; border: 0.5px solid var(--dsw-alias-border-l1, rgba(127,127,127,0.28)); border-radius: var(--dsw-radius-md, 8px); background: var(--dsw-specific-input-major, var(--dsw-alias-bg-layer-1, transparent)); color: var(--dsw-alias-label-primary, inherit); font-size: 12px; font-family: inherit; outline: none; }',
        '.dsh-council-input:focus, .dsh-council-select:focus { border-color: var(--dsw-alias-state-business-primary, #4d6bfe); }',
        '.dsh-council-mono { font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; font-size: 11.5px; }',
        '.dsh-council-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }',
        '.dsh-council-btn { height: 30px; padding: 0 11px; border-radius: var(--dsw-radius-md, 8px); border: 0.5px solid var(--dsw-alias-border-l1, rgba(127,127,127,0.28)); background: var(--dsw-alias-bg-layer-1, transparent); color: var(--dsw-alias-label-primary, inherit); font-size: 12px; font-weight: 500; cursor: pointer; display: inline-flex; align-items: center; gap: 5px; }',
        '.dsh-council-btn:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover, rgba(127,127,127,0.08)); }',
        '.dsh-council-btn:disabled { opacity: 0.45; cursor: default; }',
        '.dsh-council-btn-primary { background: var(--dsw-alias-state-business-primary, #4d6bfe); border-color: transparent; color: #fff; }',
        '.dsh-council-btn-primary:hover:not(:disabled) { filter: brightness(1.06); background: var(--dsw-alias-state-business-primary, #4d6bfe); }',
        '.dsh-council-btn-danger { color: var(--dsw-alias-state-error-primary, #dc2626); }',
        '.dsh-council-check { display: flex; align-items: center; gap: 8px; cursor: pointer; user-select: none; font-size: 12.5px; }',
        '.dsh-council-badge { font-size: 11px; padding: 1px 7px; border-radius: 999px; font-weight: 500; background: rgba(127,127,127,0.12); color: var(--dsw-alias-label-secondary, inherit); }',
        '.dsh-council-badge-ok { background: rgba(16,185,129,0.14); color: #10b981; }',
        '.dsh-council-notice { padding: 8px 12px; border-radius: 8px; font-size: 12px; border: 0.5px solid var(--dsw-alias-border-l2, rgba(127,127,127,0.2)); background: rgba(127,127,127,0.05); word-break: break-word; }',
        '.dsh-council-notice-ok { border-color: rgba(16,185,129,0.35); background: rgba(16,185,129,0.08); }',
        '.dsh-council-notice-err { border-color: rgba(220,38,38,0.35); background: rgba(220,38,38,0.08); color: var(--dsw-alias-state-error-primary, #dc2626); }',
        '.dsh-council-run { padding: 8px 10px; border-radius: 8px; border: 0.5px solid var(--dsw-alias-border-l2, rgba(127,127,127,0.18)); display: flex; flex-direction: column; gap: 3px; font-size: 12px; }',
      ].join('\\n');
      document.head.appendChild(style);
      return function () {
        var el = document.getElementById(STYLE_ID);
        if (el && el.parentNode) el.parentNode.removeChild(el);
      };
    }

    async function apiJson(path, options) {
      var res = await fetch(API_BASE + path, Object.assign({
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
      }, options || {}));
      var data = {};
      try { data = await res.json(); } catch (_e) {}
      if (!res.ok) throw new Error(data.error || ('HTTP ' + res.status));
      return data;
    }

    function routeKey(seat) {
      return (seat.provider || '') + '::' + (seat.model || '');
    }

    function shortIdFromModel(model, fallbackIdx) {
      var slug = String(model || '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 16)
        .replace(/-+$/, '');
      return slug || ('seat-' + (fallbackIdx + 1));
    }

    function createCouncilConfigForm(ctx) {
      return function CouncilConfigForm() {
        var zh = isZhLocale(ctx);
        var stateHook = React.useState(null);
        var state = stateHook[0];
        var setState = stateHook[1];

        var draftHook = React.useState(null);
        var draft = draftHook[0];
        var setDraft = draftHook[1];

        var busyHook = React.useState(false);
        var busy = busyHook[0];
        var setBusy = busyHook[1];

        var msgHook = React.useState(null);
        var msg = msgHook[0];
        var setMsg = msgHook[1];

        function hydrate(data) {
          setState(data);
          var eff = data.effective || {};
          setDraft({
            enabled: eff.enabled !== false,
            proposers: (eff.defaultProposers || []).map(function (s) { return Object.assign({}, s); }),
            reviewersMatchProposers: eff.reviewersMatchProposers !== false,
            reviewers: (eff.defaultReviewers || []).map(function (s) { return Object.assign({}, s); }),
            minQuorum: eff.minQuorum || 2,
          });
        }

        function reload() {
          setBusy(true);
          apiJson('/state', { method: 'GET' })
            .then(function (data) { hydrate(data); })
            .catch(function (err) { setMsg({ kind: 'err', text: String(err.message || err) }); })
            .finally(function () { setBusy(false); });
        }

        React.useEffect(function () { reload(); }, []);

        if (!draft || !state) {
          return h('div', { className: 'dsh-council-cfg' }, zh ? '正在加载 Council 配置...' : 'Loading Council settings...');
        }

        var models = state.availableModels || [];
        var modelMap = {};
        for (var i = 0; i < models.length; i++) {
          modelMap[models[i].provider + '::' + models[i].model] = models[i];
        }

        function updateRoster(field, index, patch) {
          setDraft(function (prev) {
            var list = prev[field].slice();
            list[index] = Object.assign({}, list[index], patch);
            var next = Object.assign({}, prev);
            next[field] = list;
            return next;
          });
        }

        function addSeat(field) {
          setDraft(function (prev) {
            var list = prev[field].slice();
            var used = {};
            for (var u = 0; u < list.length; u++) used[routeKey(list[u])] = true;
            var picked = null;
            for (var mIdx = 0; mIdx < models.length; mIdx++) {
              var cand = models[mIdx];
              if (!used[cand.provider + '::' + cand.model]) { picked = cand; break; }
            }
            if (!picked) picked = models[0] || { provider: '', model: '', label: '', efforts: [] };
            var idx = list.length;
            list.push({
              id: shortIdFromModel(picked.model, idx) + '-' + (idx + 1),
              label: picked.label || picked.model,
              provider: picked.provider,
              model: picked.model,
              reasoningEffort: picked.defaultEffort || (picked.efforts && picked.efforts.indexOf('medium') >= 0 ? 'medium' : ''),
            });
            var next = Object.assign({}, prev);
            next[field] = list;
            return next;
          });
        }

        function removeSeat(field, index) {
          setDraft(function (prev) {
            var list = prev[field].slice();
            list.splice(index, 1);
            var next = Object.assign({}, prev);
            next[field] = list;
            return next;
          });
        }

        function renderRoster(field, title, subtitle, minCount) {
          var seats = draft[field] || [];
          return h('div', { className: 'dsh-council-zone' },
            h('div', { className: 'dsh-council-head' },
              h('div', null,
                h('h4', { className: 'dsh-council-title' }, title + ' (' + seats.length + ')'),
                h('p', { className: 'dsh-council-sub' }, subtitle)
              ),
              h('button', { type: 'button', className: 'dsh-council-btn', disabled: busy, onClick: function () { addSeat(field); } },
                zh ? '+ 添加席位' : '+ Add Seat'
              )
            ),
            seats.map(function (seat, idx) {
              var key = routeKey(seat);
              var meta = modelMap[key];
              var efforts = (meta && meta.efforts && meta.efforts.length > 0)
                ? meta.efforts
                : ['low', 'medium', 'high', 'xhigh', 'max'];
              var hasOption = Boolean(meta);
              return h('div', { key: field + '-' + idx, className: 'dsh-council-seat' },
                h('input', {
                  className: 'dsh-council-input dsh-council-mono',
                  value: seat.id || '',
                  placeholder: 'seat-id',
                  title: zh ? '席位短 ID (揭盲后显示)' : 'Seat short ID',
                  onChange: function (e) { updateRoster(field, idx, { id: e.target.value }); },
                }),
                h('select', {
                  className: 'dsh-council-select dsh-council-mono',
                  value: key,
                  onChange: function (e) {
                    var val = e.target.value;
                    var sep = val.indexOf('::');
                    if (sep <= 0) return;
                    var prov = val.slice(0, sep);
                    var mod = val.slice(sep + 2);
                    var chosen = modelMap[val];
                    updateRoster(field, idx, {
                      provider: prov,
                      model: mod,
                      label: (chosen && chosen.label) || mod,
                    });
                  },
                },
                  !hasOption ? h('option', { value: key }, seat.provider + ' / ' + seat.model + ' (custom)') : null,
                  models.map(function (m) {
                    var k = m.provider + '::' + m.model;
                    return h('option', { key: k, value: k }, '[' + m.provider + '] ' + m.model);
                  })
                ),
                h('select', {
                  className: 'dsh-council-select',
                  value: seat.reasoningEffort || '',
                  title: zh ? '推理强度' : 'Reasoning effort',
                  onChange: function (e) { updateRoster(field, idx, { reasoningEffort: e.target.value || undefined }); },
                },
                  h('option', { value: '' }, zh ? '默认强度' : 'Default'),
                  efforts.map(function (ef) { return h('option', { key: ef, value: ef }, ef); })
                ),
                h('button', {
                  type: 'button',
                  className: 'dsh-council-btn dsh-council-btn-danger',
                  disabled: busy || seats.length <= minCount,
                  onClick: function () { removeSeat(field, idx); },
                }, zh ? '移除' : 'Remove')
              );
            })
          );
        }

        async function handleSave() {
          if (draft.proposers.length < 2) {
            setMsg({ kind: 'err', text: zh ? '方案智能体至少需要 2 个席位才能进行盲评。' : 'At least 2 proposer seats are required.' });
            return;
          }
          if (!draft.reviewersMatchProposers && draft.reviewers.length < 1) {
            setMsg({ kind: 'err', text: zh ? '自定义评审智能体时至少需要 1 个席位。' : 'At least 1 reviewer seat is required.' });
            return;
          }
          setBusy(true);
          setMsg(null);
          try {
            await apiJson('/config', {
              method: 'PUT',
              body: JSON.stringify({
                enabled: draft.enabled,
                proposers: draft.proposers,
                reviewersMatchProposers: draft.reviewersMatchProposers,
                reviewers: draft.reviewersMatchProposers ? draft.proposers : draft.reviewers,
                minQuorum: Math.max(1, Number(draft.minQuorum) || 2),
              }),
            });
            var fresh = await apiJson('/state', { method: 'GET' });
            hydrate(fresh);
            setMsg({
              kind: 'ok',
              text: (zh ? '已保存至 ' : 'Saved to ') + (fresh.configPath || '~/.dsh/tool-council.config.json') + (zh ? '，立即生效。' : ' (active immediately).'),
            });
          } catch (err) {
            setMsg({ kind: 'err', text: String(err.message || err) });
          } finally {
            setBusy(false);
          }
        }

        async function handleReset() {
          setBusy(true);
          setMsg(null);
          try {
            await apiJson('/reset', { method: 'POST', body: '{}' });
            var fresh = await apiJson('/state', { method: 'GET' });
            hydrate(fresh);
            setMsg({ kind: 'ok', text: zh ? '已恢复 profile 默认席位配置。' : 'Reset to profile defaults.' });
          } catch (err) {
            setMsg({ kind: 'err', text: String(err.message || err) });
          } finally {
            setBusy(false);
          }
        }

        var runs = state.recentRuns || [];

        return h('div', { className: 'dsh-council-cfg' },
          h('div', { className: 'dsh-council-zone' },
            h('div', { className: 'dsh-council-head' },
              h('div', null,
                h('h4', { className: 'dsh-council-title' }, zh ? '多模型盲评议会 (council_open / seal / tally)' : 'Blind Council (open / seal / tally)'),
                h('p', { className: 'dsh-council-sub' },
                  zh
                    ? '通用多模型议会调度原语：主智能体通过 DSH 原生 subagent 并行调度各席位（不限场景、不限篇幅与产物形态、无超时上限），本插件提供毫秒级随机匿名盲封与去自偏计票/计分。'
                    : 'General-purpose blind council primitives for DSH native managed subagents: works for quick votes, debates, or multi-file designs with zero artificial timeouts, code-level blind sealing, and Peer-Only tallying.'
                )
              ),
              h('span', { className: 'dsh-council-badge ' + (draft.enabled ? 'dsh-council-badge-ok' : '') },
                draft.enabled ? (zh ? '已启用' : 'Enabled') : (zh ? '已停用' : 'Disabled')
              )
            ),
            h('label', { className: 'dsh-council-check' },
              h('input', { type: 'checkbox', checked: draft.enabled, onChange: function (e) { setDraft(Object.assign({}, draft, { enabled: e.target.checked })); } }),
              h('span', null, zh ? '启用盲评议会工具 (council_open / council_seal / council_tally)' : 'Enable council_open / council_seal / council_tally')
            )
          ),

          renderRoster(
            'proposers',
            zh ? 'Phase 1 · 发言 / 提案席位 (Proposers)' : 'Phase 1 · Proposers / Participants',
            zh ? '不限内容与形态：简单议题可直接文本回复/投票，复杂议题可在各自目录 raw/<seatId>/ 产出任意文件，全程在 DSH 界面可见、可干预。' : 'Unconstrained output: seats can reply inline for quick votes/opinions or write arbitrary files into raw/<seatId>/ via native DSH subagent.',
            2
          ),

          h('div', { className: 'dsh-council-zone' },
            h('label', { className: 'dsh-council-check' },
              h('input', {
                type: 'checkbox',
                checked: draft.reviewersMatchProposers,
                onChange: function (e) {
                  var checked = e.target.checked;
                  setDraft(function (prev) {
                    return Object.assign({}, prev, {
                      reviewersMatchProposers: checked,
                      reviewers: checked ? prev.proposers.slice() : (prev.reviewers.length > 0 ? prev.reviewers : prev.proposers.slice()),
                    });
                  });
                },
              }),
              h('span', null, zh ? 'Phase 2 评审/投票席位与 Phase 1 一致 (N×N 交叉盲评，council_tally 自动剔除自评与自投)' : 'Mirror Phase 1 seats for Phase 2 blind review / voting (council_tally excludes self-model scores & self-votes)')
            )
          ),

          !draft.reviewersMatchProposers
            ? renderRoster(
                'reviewers',
                zh ? 'Phase 2 · 独立评审 / 投票席位 (Blind Reviewers)' : 'Phase 2 · Independent Blind Reviewers / Voters',
                zh ? '独立指定盲评或投票模型席位；仅接收匿名后的 Option A/B/C 内容。' : 'Configure a custom reviewer/voter panel evaluating only anonymized Option A/B/C submissions.',
                1
              )
            : null,

          h('div', { className: 'dsh-council-zone' },
            h('div', { className: 'dsh-council-field', style: { maxWidth: '240px' } },
              h('span', { className: 'dsh-council-label' }, zh ? '封箱最小提交数 (minQuorum)' : 'Minimum Sealed Submissions (minQuorum)'),
              h('input', {
                type: 'number',
                min: 2,
                max: 10,
                className: 'dsh-council-input',
                value: draft.minQuorum,
                onChange: function (e) { setDraft(Object.assign({}, draft, { minQuorum: Number(e.target.value) })); },
              })
            ),
            h('p', { className: 'dsh-council-sub' }, zh ? '提示：选中的模型需同时在 DSH「子代理模型选择」白名单中放行，原生 subagent 工具才可跨模型调度。' : 'Note: Selected routes must also be allowed in DSH Subagent Model Selection settings.'),
            h('div', { className: 'dsh-council-row' },
              h('button', { type: 'button', className: 'dsh-council-btn dsh-council-btn-primary', disabled: busy, onClick: handleSave },
                zh ? '保存配置' : 'Save Settings'
              ),
              h('button', { type: 'button', className: 'dsh-council-btn', disabled: busy, onClick: handleReset },
                zh ? '恢复默认' : 'Reset Defaults'
              ),
              h('button', { type: 'button', className: 'dsh-council-btn', disabled: busy, onClick: reload },
                zh ? '刷新模型列表' : 'Refresh Models'
              )
            ),
            msg ? h('div', { className: 'dsh-council-notice ' + (msg.kind === 'ok' ? 'dsh-council-notice-ok' : 'dsh-council-notice-err') }, msg.text) : null
          ),

          runs.length > 0 ? h('div', { className: 'dsh-council-zone' },
            h('h4', { className: 'dsh-council-title' }, zh ? '最近盲评记录 (' + runs.length + ')' : 'Recent Council Runs (' + runs.length + ')'),
            runs.map(function (r) {
              return h('div', { key: r.runId, className: 'dsh-council-run' },
                h('div', { className: 'dsh-council-head' },
                  h('strong', null, r.topic),
                  h('span', { className: 'dsh-council-badge' }, r.status + ' · ' + r.proposalCount + ' proposals · reviews ' + r.reviewQuorum)
                ),
                h('div', { className: 'dsh-council-sub dsh-council-mono' },
                  'id=' + r.runId + (r.leaderSeatId ? (' · leader=' + r.leaderSeatId + (r.rankingDisagreement ? ' · split-vote' : ' · consensus')) : '')
                )
              );
            })
          ) : null
        );
      };
    }

    exports.apply = function apply(ctx) {
      var disposeStyles = ensureStyles();
      if (ctx && typeof ctx.inject === 'function') {
        ctx.inject(['slots'], function (scope) {
          var ConfigComp = createCouncilConfigForm(ctx);
          scope.effect(function () {
            return scope.slots.inject('plugins.bundle.config', function () {
              return scope.slots.register({
                name: 'plugins.bundle.config',
                key: ${JSON.stringify(pkg.name)},
              }, ConfigComp);
            });
          }, 'tool-council:bundle-config');
        });
      }
      if (ctx && typeof ctx.effect === 'function') {
        ctx.effect(function () {
          return function () { disposeStyles(); };
        }, 'tool-council:client-cleanup');
      }
    };

    return module.exports;
  },
});
`

writeFileSync(outFile, clientBundle, 'utf8')
console.log(`Built DSH client bundle: ${outFile} (${Buffer.byteLength(clientBundle)} bytes)`)
