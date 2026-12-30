const themes = [
  ['indigo', '雀羽靛蓝', 'light', '小麻雀默认'],
  ['jade', '雨后青瓷', 'light', '松绿与薄荷白'],
  ['paper', '琥珀纸笺', 'light', '暖纸与赤陶'],
  ['code', '深灰代码', 'dark', 'VS Code 风格'],
  ['nord', '北境冰川', 'dark', 'Nord 风格'],
  ['neon', '星际霓虹', 'dark', '电光青与星云紫'],
]
const key = 'xiaomaque-appearance-v1'
const system = matchMedia('(prefers-color-scheme: dark)')
const defaults = { mode: 'light', light: 'indigo', dark: 'code' }

function load() {
  const value = { ...defaults }
  try {
    const saved = JSON.parse(localStorage.getItem(key))
    if (['light', 'dark', 'system'].includes(saved?.mode)) value.mode = saved.mode
    for (const [id, , scheme] of themes) if (saved?.[scheme] === id) value[scheme] = id
  } catch {
    // Storage can be disabled, or contain preferences from an older build.
  }
  return value
}

let preference = load()
let temporary = false
function apply() {
  const { mode, light, dark } = preference
  const auto = mode === 'system'
  const isDark = auto ? system.matches : mode === 'dark'
  const current = isDark ? dark : light
  const root = document.documentElement
  root.dataset.theme = current
  root.dataset.scheme = isDark ? 'dark' : 'light'
  const name = (id) => themes.find(([value]) => value === id)[1]
  for (const button of document.querySelectorAll('.theme-launch'))
    button.title = '切换主题 · ' + name(current)
  const picker = document.querySelector('#appearance')
  if (!picker) return
  for (const card of picker.querySelectorAll('[data-choice]'))
    card.setAttribute('aria-pressed', String(card.dataset.choice === current))
  picker.querySelector('[role=switch]').setAttribute('aria-checked', String(auto))
  picker.querySelector('.scheme-pair').textContent =
    '浅色用「' + name(light) + '」，深色用「' + name(dark) + '」'
  picker.querySelector('.theme-notice').textContent = temporary
    ? '浏览器限制了本地存储，本次选择仅在此标签页有效。'
    : auto
      ? '点选主题可关闭自动切换，固定当前配色。'
      : '主题仅保存在此浏览器中。'
}

function save(next) {
  preference = next
  try {
    localStorage.setItem(key, JSON.stringify(next))
    temporary = false
  } catch {
    temporary = true
  }
  apply()
}

export function installThemes(icon) {
  const button = '<button type="button" class="theme-launch" data-open="appearance" aria-label="切换主题">'
  document
    .querySelector('#sidebar .brand')
    .insertAdjacentHTML('beforeend', button + icon('palette') + '</button>')
  document.querySelector('#login').insertAdjacentHTML('beforeend', button + icon('palette') + '外观</button>')
  document.querySelector('[data-open="account"]').title = '设置 · 密码、外观与 AI 接入'
  apply()
  system.addEventListener('change', apply)
  addEventListener('storage', (event) => {
    if (event.key !== key && event.key !== null) return
    preference = load()
    temporary = false
    apply()
  })
}

// Miniature workspaces use the same CSS variables as the full-size view.
function card([id, title, , caption], icon) {
  return `<button class="theme-card" data-choice="${id}" aria-pressed="false">
    <span class="theme-preview" data-theme="${id}" aria-hidden="true">
      <svg viewBox="0 0 180 96" fill="none">
        <rect width="43" height="96" fill="var(--sidebar)"/>
        <rect x="7" y="9" width="12" height="12" rx="4" fill="var(--accent)"/>
        <path d="M24 15h10" stroke="var(--ink)" stroke-width="3"/>
        <rect x="6" y="29" width="31" height="10" rx="3" fill="var(--pale)"/>
        <path d="M11 34h19" stroke="var(--accent)" stroke-width="3"/>
        <path d="M11 47h15m-15 12h19M11 71h12" stroke="var(--muted)" stroke-width="2.5" opacity=".55"/>
        <path d="M43 0v96M43 21h137" stroke="var(--line)"/>
        <circle cx="54" cy="11" r="2.4" fill="var(--extra)"/>
        <path d="M62 11h19" stroke="var(--muted)" stroke-width="3"/>
        <rect x="147" y="7" width="23" height="8" rx="3" fill="var(--button)"/>
        <text x="57" y="54" fill="var(--ink)" stroke="none" font-size="28" font-family="Georgia,serif" font-weight="bold">Aa</text>
        <path d="M58 65h46m6 0h26m-78 15h57" stroke="var(--muted)" stroke-width="3" opacity=".55"/>
        <path d="M58 72.5h18m5 0h35" stroke="var(--accent)" stroke-width="3"/>
        <path d="M121 72.5h24" stroke="var(--extra)" stroke-width="3"/>
      </svg>
    </span>
    <span class="theme-label">${title}<span class="theme-selected">${icon('check')}</span></span>
    <small>${caption}</small>
  </button>`
}

export function showThemes(panel, icon, tabs) {
  panel.innerHTML =
    tabs +
    `<section id="appearance" aria-label="主题配色">
    <div class="theme-grid">${themes.map((theme) => card(theme, icon)).join('')}</div>
    <button class="theme-follow" role="switch" aria-checked="false" aria-label="跟随系统">
      <span>跟随系统<small class="scheme-pair"></small></span>
      <span class="theme-switch" aria-hidden="true"></span>
    </button>
    <small class="theme-notice" role="status"></small>
  </section>`
  const picker = panel.querySelector('#appearance')
  picker.querySelector('.theme-follow').onclick = () => {
    const mode = preference.mode === 'system' ? document.documentElement.dataset.scheme : 'system'
    save({ ...preference, mode })
  }
  for (const [id, , scheme] of themes)
    picker.querySelector(`[data-choice="${id}"]`).onclick = () =>
      save({ ...preference, mode: scheme, [scheme]: id })
  apply()
}
