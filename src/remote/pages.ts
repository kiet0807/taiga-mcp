/** The few pages a person sees: the front page, the sign-in form, and a dead end. No scripts. */

import { createHash } from 'node:crypto';
import { SERVER_INFO } from '../server.js';
import type { Operator } from './config.js';

/**
 * The one script any page carries: copy buttons on the front page. The buttons start hidden, so
 * without scripts nobody sees a button that does nothing. Allowed by its hash in the
 * Content-Security-Policy, so no other script can run.
 */
const COPY_SCRIPT =
  "(function(){var s=document.getElementById('copy-status');" +
  "document.querySelectorAll('button[data-copy]').forEach(function(b){b.hidden=false;" +
  "b.addEventListener('click',function(){var t=document.getElementById(b.getAttribute('data-copy'));" +
  'if(!t||!navigator.clipboard)return;navigator.clipboard.writeText(t.textContent).then(function(){' +
  "b.classList.add('done');if(s)s.textContent=s.getAttribute('data-done');" +
  "setTimeout(function(){b.classList.remove('done');if(s)s.textContent='';},1600);});});});})();";

/** For the Content-Security-Policy: the only script allowed to run. */
export const SCRIPT_HASH = `'sha256-${createHash('sha256').update(COPY_SCRIPT).digest('base64')}'`;

const COPY_ICON =
  '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/></svg>' +
  '<svg class="ok" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>';

/** Text to copy, in a box with a copy button (shown once the script runs). */
function snippet(tag: 'code' | 'pre', id: string, text: string, label: string, main = false): string {
  const escaped = escape(label);
  const buttonLabel = main ? `<span class="copy-label">${escaped}</span>` : '';
  return `<div class="snippet${main ? ' snippet-main' : ''}"><${tag} id="${id}">${escape(text)}</${tag}><button type="button" class="copy" data-copy="${id}" aria-label="${escaped}" title="${escaped}" hidden>${COPY_ICON}${buttonLabel}</button></div>`;
}

export type Lang = 'en' | 'vi';

const TEXT = {
  en: {
    signInTitle: 'Sign in to Taiga',
    wants: (app: string, host: string) =>
      `${app} is asking to read your Taiga projects at ${host}. It can only read: nothing in Taiga will be changed.`,
    wantsAny: (app: string) =>
      `${app} is asking to read your Taiga projects. It can only read: nothing in Taiga will be changed.`,
    wantsWrite: (app: string, host: string) =>
      `${app} is asking for access to your Taiga projects at ${host}. It can read them, and change them only if you tick the box below.`,
    wantsWriteAny: (app: string) =>
      `${app} is asking for access to your Taiga projects. It can read them, and change them only if you tick the box below.`,
    allowWrite: 'Also let it create items, change them and comment, as me',
    allowWriteHint:
      'Changes appear in Taiga under your name. Nothing can be deleted. Leave it unticked to allow reading only.',
    anApp: 'An app',
    address: 'Taiga address',
    addressHint: 'The address you open Taiga at. For Taiga cloud: tree.taiga.io',
    badAddress: 'No Taiga could be reached at that address. Use the address you open Taiga at.',
    username: 'Username or email',
    password: 'Password',
    submit: 'Sign in and allow',
    cancel: 'Cancel, do not sign in',
    runBy: 'This server is run by',
    runByUnknown: (host: string) =>
      `Whoever runs ${host} has not said who they are. If you do not know, do not sign in.`,
    notTaiga: 'It is not part of Taiga.',
    about: 'What happens with my password and my data?',
    aboutPoints: [
      'Your password goes through this server to your Taiga once, to sign in. It is not stored or logged.',
      'What the app asks for passes through this server on its way from Taiga to the app, and from there to the AI behind it. Nothing of it is saved in a database. A file that was read stays in memory for up to 10 minutes.',
      'To stop, disconnect Taiga in the app. The connection ends by itself when Taiga’s own sign-in runs out, usually after 8 days without use.',
    ],
    sourceCode: 'Source code',
    security: 'Report a problem',
    selfHost: 'Run it on your own computer instead',
    returnsTo: (host: string) => `After signing in you are sent back to ${host}.`,
    returnsLocal: 'After signing in you are sent back to an app on this computer.',
    onlyIfYou: 'Continue only if you started this connection yourself, from that app.',
    rejected: 'Taiga did not accept that username and password. Try again.',
    unavailable: 'Taiga could not be reached just now. Try again in a moment.',
    tooMany: 'Too many attempts. Wait a few minutes and try again.',
    expiredTitle: 'This sign-in page has expired',
    expiredBody: 'Go back to the app you came from and connect to Taiga again.',
    homeTitle: 'Taiga for AI assistants',
    pageTitle: 'Taiga for AI assistants: ask Claude about your projects',
    description:
      'Connect Claude or any MCP app to Taiga and ask about projects, sprints, user stories, tasks and issues in plain words. Read-only, with your own Taiga account.',
    descriptionWrite:
      'Connect Claude or any MCP app to Taiga and ask about projects, sprints, user stories, tasks and issues in plain words, or have it create and update them. With your own Taiga account.',
    writeFact: [
      'Changes only if you allow',
      'Reading by default. Creating, changing and commenting only if you tick a box at sign-in. Nothing can be deleted.',
    ],
    writeExample: 'Create a task “Write the release notes” on story 42 and assign it to me.',
    homeLead: (host: string) =>
      `Ask Claude, or another AI assistant, about your projects, sprints, user stories, tasks, issues and wiki at ${host}, in plain words.`,
    homeLeadAny:
      'Ask Claude, or another AI assistant, about your Taiga projects, sprints, user stories, tasks, issues and wiki in plain words: on Taiga cloud or on your company’s own Taiga.',
    facts: [
      ['Read-only', 'It looks things up. It cannot change anything in Taiga.'],
      ['Your own account', 'You sign in as yourself and see what Taiga lets you see.'],
      ['Nothing stored', 'No database. Your password goes to Taiga once, to sign in.'],
    ],
    connect: 'Connect',
    asks: 'What you can ask',
    examples: [
      'Which stories in the current sprint are not done yet?',
      'What is Linh working on this sprint?',
      'Find the story about exporting invoices as PDF.',
      'Which tasks are left on story 42?',
      'How many tasks did I finish in October?',
      'Where did we write down the release steps?',
    ],
    builtBy: 'Built by',
    signInStepAny: 'Press Connect, enter the address of your Taiga, and sign in with your Taiga account.',
    steps: [
      'Copy this address:',
      'In Claude, open Settings → Connectors → Add custom connector, and paste the address.',
      'Press Connect and sign in with your Taiga account.',
      'Ask in plain words. Claude looks the answer up in Taiga.',
    ],
    otherApps: 'Other AI apps',
    webApps: 'In the browser',
    toolApps: 'In an editor or a terminal',
    copy: 'Copy',
    copied: 'Copied',
    otherAppsLead:
      'Any app that supports remote MCP servers connects with the same address, and asks you to sign in to Taiga the first time. Menus move between versions: if a step looks different, look for “MCP”, “connector” or “tools” in the app’s settings.',
    howTo: {
      claude: 'The steps above, on claude.ai or in the Claude desktop app.',
      lechat:
        'Connectors → + Add Connector → Custom MCP Connector tab. Name it taiga (no spaces), paste the address, press Connect and sign in. Only the administrator of the Le Chat account can add connectors; on Free and Pro plans that is the account owner.',
      perplexity:
        'Plugins in the sidebar (or Customize → Connectors) → Add custom → Add MCP connector → Remote. Name it Taiga, paste the address, set Authentication to OAuth and Transport to Streamable HTTP, tick the acknowledgement and press Add. Then open the connector card to sign in. In an organization, an administrator must first allow members to add custom connectors.',
      claudeCode: 'In a terminal, then type /mcp in Claude Code and choose taiga to sign in:',
      chatgpt:
        'Settings → Apps & Connectors → Advanced settings: turn on Developer mode. Then Create, paste the address, choose OAuth and sign in. Needs a plan with developer mode.',
      vscode:
        'Command palette → “MCP: Add Server” → HTTP, paste the address and name it taiga. Or put this in .vscode/mcp.json. Use it from Copilot Chat in Agent mode.',
      cursor: 'Settings → MCP → Add new MCP server, or put this in ~/.cursor/mcp.json:',
      gemini: 'Put this in ~/.gemini/settings.json, then type /mcp auth taiga to sign in:',
      codex: 'In a terminal:',
      windsurf: 'Put this in ~/.codeium/windsurf/mcp_config.json:',
      otherName: 'Other MCP apps',
      other:
        'Use the address as a remote or “Streamable HTTP” server. Sign-in is OAuth, found by the app itself; there is no key to paste.',
    },
  },
  vi: {
    signInTitle: 'Đăng nhập Taiga',
    wants: (app: string, host: string) =>
      `${app} xin quyền đọc các project Taiga của bạn tại ${host}. Chỉ đọc: không có gì trên Taiga bị thay đổi.`,
    wantsAny: (app: string) =>
      `${app} xin quyền đọc các project Taiga của bạn. Chỉ đọc: không có gì trên Taiga bị thay đổi.`,
    wantsWrite: (app: string, host: string) =>
      `${app} xin quyền truy cập các project Taiga của bạn tại ${host}. Ứng dụng được đọc, và chỉ được sửa nếu bạn tick ô bên dưới.`,
    wantsWriteAny: (app: string) =>
      `${app} xin quyền truy cập các project Taiga của bạn. Ứng dụng được đọc, và chỉ được sửa nếu bạn tick ô bên dưới.`,
    allowWrite: 'Cho phép cả tạo mục mới, sửa và bình luận dưới tên tôi',
    allowWriteHint:
      'Mọi thay đổi hiện trên Taiga dưới tên bạn. Không xóa được gì. Để trống nếu chỉ cho phép đọc.',
    anApp: 'Một ứng dụng',
    address: 'Địa chỉ Taiga',
    addressHint: 'Địa chỉ bạn vẫn mở Taiga. Với Taiga cloud: tree.taiga.io',
    badAddress: 'Không kết nối được Taiga ở địa chỉ này. Hãy dùng địa chỉ bạn vẫn mở Taiga.',
    username: 'Tên đăng nhập hoặc email',
    password: 'Mật khẩu',
    submit: 'Đăng nhập và cho phép',
    cancel: 'Hủy, không đăng nhập',
    runBy: 'Máy chủ này do',
    runByUnknown: (host: string) =>
      `Người vận hành ${host} chưa cho biết mình là ai. Nếu bạn không biết đó là ai, đừng đăng nhập.`,
    notTaiga: 'Đây không phải sản phẩm của Taiga.',
    about: 'Mật khẩu và dữ liệu của tôi được xử lý thế nào?',
    aboutPoints: [
      'Mật khẩu đi qua máy chủ này tới Taiga của bạn một lần để đăng nhập. Mật khẩu không được lưu hay ghi log.',
      'Những gì ứng dụng hỏi sẽ đi qua máy chủ này, từ Taiga tới ứng dụng, rồi tới AI phía sau ứng dụng đó. Không có gì được lưu vào cơ sở dữ liệu. Tệp đã đọc được giữ trong bộ nhớ tối đa 10 phút.',
      'Muốn dừng, hãy ngắt kết nối Taiga trong ứng dụng. Kết nối cũng tự hết hạn cùng phiên đăng nhập của Taiga, thường sau 8 ngày không dùng.',
    ],
    sourceCode: 'Mã nguồn',
    security: 'Báo sự cố',
    selfHost: 'Tự chạy trên máy của bạn',
    returnsTo: (host: string) => `Sau khi đăng nhập, bạn được đưa về ${host}.`,
    returnsLocal: 'Sau khi đăng nhập, bạn được đưa về một ứng dụng trên máy này.',
    onlyIfYou: 'Chỉ tiếp tục nếu chính bạn vừa bắt đầu kết nối này từ ứng dụng đó.',
    rejected: 'Taiga không chấp nhận tên đăng nhập và mật khẩu này. Hãy thử lại.',
    unavailable: 'Hiện chưa kết nối được tới Taiga. Hãy thử lại sau ít phút.',
    tooMany: 'Bạn đã thử quá nhiều lần. Hãy đợi vài phút rồi thử lại.',
    expiredTitle: 'Trang đăng nhập đã hết hạn',
    expiredBody: 'Hãy quay lại ứng dụng bạn đang dùng và kết nối Taiga lại từ đầu.',
    homeTitle: 'Taiga cho trợ lý AI',
    pageTitle: 'Taiga cho trợ lý AI: hỏi Claude về project của bạn',
    description:
      'Kết nối Claude hoặc ứng dụng MCP bất kỳ với Taiga để hỏi về project, sprint, user story, task và issue bằng lời bình thường. Chỉ đọc, dùng chính tài khoản Taiga của bạn.',
    descriptionWrite:
      'Kết nối Claude hoặc ứng dụng MCP bất kỳ với Taiga để hỏi về project, sprint, user story, task và issue bằng lời bình thường, hoặc nhờ tạo và cập nhật chúng. Dùng chính tài khoản Taiga của bạn.',
    writeFact: [
      'Chỉ sửa khi bạn cho phép',
      'Mặc định chỉ đọc. Chỉ tạo, sửa và bình luận nếu bạn tick một ô khi đăng nhập. Không xóa được gì.',
    ],
    writeExample: 'Tạo task “Viết release note” cho story 42 và giao cho mình.',
    homeLead: (host: string) =>
      `Hỏi Claude, hoặc trợ lý AI khác, về project, sprint, user story, task, issue và wiki của bạn tại ${host}, bằng lời bình thường.`,
    homeLeadAny:
      'Hỏi Claude, hoặc trợ lý AI khác, về project, sprint, user story, task, issue và wiki Taiga của bạn bằng lời bình thường: trên Taiga cloud hoặc Taiga riêng của công ty bạn.',
    facts: [
      ['Chỉ đọc', 'Chỉ tra cứu. Không thay đổi được gì trên Taiga.'],
      ['Tài khoản của bạn', 'Bạn đăng nhập bằng chính mình và chỉ thấy những gì Taiga cho bạn thấy.'],
      ['Không lưu gì', 'Không có cơ sở dữ liệu. Mật khẩu chỉ gửi tới Taiga một lần để đăng nhập.'],
    ],
    connect: 'Kết nối',
    asks: 'Bạn có thể hỏi gì',
    examples: [
      'Sprint hiện tại còn story nào chưa xong?',
      'Sprint này Linh đang làm những gì?',
      'Tìm story về xuất hóa đơn ra PDF.',
      'Story 42 còn những task nào?',
      'Tháng 10 mình đã xong bao nhiêu task?',
      'Các bước release được ghi ở đâu?',
    ],
    builtBy: 'Thực hiện bởi',
    signInStepAny: 'Bấm Connect, nhập địa chỉ Taiga của bạn rồi đăng nhập bằng tài khoản Taiga.',
    steps: [
      'Sao chép địa chỉ này:',
      'Trong Claude, mở Settings → Connectors → Add custom connector rồi dán địa chỉ vào.',
      'Bấm Connect và đăng nhập bằng tài khoản Taiga của bạn.',
      'Hỏi bằng lời bình thường. Claude sẽ tra câu trả lời trên Taiga.',
    ],
    otherApps: 'Ứng dụng AI khác',
    webApps: 'Trên trình duyệt',
    toolApps: 'Trong editor hoặc terminal',
    copy: 'Sao chép',
    copied: 'Đã sao chép',
    otherAppsLead:
      'Ứng dụng nào hỗ trợ MCP server từ xa cũng kết nối bằng cùng địa chỉ này, và lần đầu sẽ yêu cầu bạn đăng nhập Taiga. Menu có thể thay đổi giữa các phiên bản: nếu không thấy đúng như dưới đây, hãy tìm mục “MCP”, “connector” hoặc “tools” trong cài đặt của ứng dụng.',
    howTo: {
      claude: 'Làm theo các bước ở trên, trên claude.ai hoặc trong app Claude cho máy tính.',
      lechat:
        'Connectors → + Add Connector → tab Custom MCP Connector. Đặt tên taiga (không dấu cách), dán địa chỉ, bấm Connect rồi đăng nhập. Chỉ quản trị viên của tài khoản Le Chat mới thêm được connector; với gói Free và Pro, đó là chủ tài khoản.',
      perplexity:
        'Plugins ở thanh bên (hoặc Customize → Connectors) → Add custom → Add MCP connector → Remote. Đặt tên Taiga, dán địa chỉ, chọn Authentication là OAuth và Transport là Streamable HTTP, tick ô xác nhận rồi bấm Add. Sau đó mở thẻ connector để đăng nhập. Trong tổ chức, quản trị viên phải bật cho thành viên tự thêm connector trước.',
      claudeCode: 'Chạy trong terminal, rồi gõ /mcp trong Claude Code và chọn taiga để đăng nhập:',
      chatgpt:
        'Settings → Apps & Connectors → Advanced settings: bật Developer mode. Sau đó bấm Create, dán địa chỉ, chọn OAuth và đăng nhập. Cần gói có Developer mode.',
      vscode:
        'Command palette → “MCP: Add Server” → HTTP, dán địa chỉ và đặt tên taiga. Hoặc thêm đoạn này vào .vscode/mcp.json. Dùng trong Copilot Chat ở chế độ Agent.',
      cursor: 'Settings → MCP → Add new MCP server, hoặc thêm đoạn này vào ~/.cursor/mcp.json:',
      gemini: 'Thêm đoạn này vào ~/.gemini/settings.json, rồi gõ /mcp auth taiga để đăng nhập:',
      codex: 'Chạy trong terminal:',
      windsurf: 'Thêm đoạn này vào ~/.codeium/windsurf/mcp_config.json:',
      otherName: 'Ứng dụng MCP khác',
      other:
        'Dùng địa chỉ này như một server từ xa hoặc “Streamable HTTP”. Đăng nhập bằng OAuth, ứng dụng tự tìm ra; không có key nào cần dán.',
    },
  },
} as const;

export type LoginError = 'rejected' | 'unavailable' | 'tooMany' | 'badAddress';

const escape = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char] ?? char,
  );

/**
 * The colours of the author's site (kietnguyen.io.vn): blue for what can be pressed, cyan for
 * focus and links, on deep navy in the dark and near-white in the light.
 */
const STYLE = `
:root { color-scheme: light dark; --bg: #f8fafc; --card: #ffffff; --inset: #eef3f9; --text: #0b1f3a; --muted: #4b5a70;
  --line: rgb(11 31 58 / 0.14); --field: rgb(11 31 58 / 0.4); --primary: #2563eb; --primary-hover: #1d4ed8;
  --ring: #2563eb; --glow: rgb(37 99 235 / 0.11); --link: #1d4ed8; --grid: rgb(11 31 58 / 0.035);
  --accent-soft: #eff6ff; --accent-border: rgb(37 99 235 / 0.34);
  --card-shadow: 0 12px 32px -24px rgb(11 31 58 / 0.16);
  --error-bg: #fdecec; --error: #a12626; }
@media (prefers-color-scheme: dark) { :root { --bg: #0a0f1a; --card: #0f1e36; --inset: #122543; --text: #e6edf5;
  --muted: #a3b1c2; --line: rgb(192 199 209 / 0.16); --field: rgb(192 199 209 / 0.42); --ring: #22d3ee;
  --glow: rgb(37 99 235 / 0.16); --link: #67e8f9; --grid: rgb(148 197 255 / 0.035);
  --accent-soft: #142c52; --accent-border: rgb(96 165 250 / 0.42);
  --card-shadow: 0 16px 36px -24px rgb(0 0 0 / 0.55);
  --error-bg: rgb(248 113 113 / 0.14); --error: #fca5a5; } }
* { box-sizing: border-box; }
body { margin: 0; min-height: 100vh; padding: 28px 16px 40px; color: var(--text);
  background:
    radial-gradient(48rem 26rem at 50% -8rem, var(--glow), transparent 70%) no-repeat,
    linear-gradient(var(--grid) 1px, transparent 1px) 0 0 / 100% 32px,
    linear-gradient(90deg, var(--grid) 1px, transparent 1px) 0 0 / 32px 100%,
    var(--bg);
  font: 16px/1.5 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
main { max-width: 460px; margin: 4vh auto 0; padding: 32px 30px; background: var(--card);
  border: 1px solid var(--line); border-radius: 14px; box-shadow: var(--card-shadow); }
main.wide { max-width: 700px; padding: 34px 36px; }
h1 { margin: 0 0 10px; font-size: 26px; font-weight: 700; line-height: 1.2; letter-spacing: -0.02em;
  color: var(--text); }
.wide h1 { font-size: 32px; line-height: 1.18; }
h2 { margin: 26px 0 12px; font-size: 18px; font-weight: 600; line-height: 1.3; letter-spacing: -0.015em;
  color: var(--text); }
a { color: var(--link); text-underline-offset: 2px; }
a:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; border-radius: 4px; }
.brand { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; margin: 0 0 22px; font-size: 14px; font-weight: 600; }
.brand img { display: block; border-radius: 8px; }
.brand .name { letter-spacing: 0.01em; }
.lang { display: flex; align-items: center; gap: 4px; margin: -6px 0 -6px auto; font-size: 13px; font-weight: 400;
  color: var(--muted); }
.lang a { display: inline-flex; align-items: center; min-height: 44px; padding: 0 6px; border-radius: 6px; }
.lang a:last-child { padding-right: 0; }
.lang [aria-current] { color: var(--text); font-weight: 600; text-decoration: none; }
p { margin: 0 0 16px; color: var(--muted); }
main:not(.wide) > p:first-of-type { margin: 0 0 18px; font-size: 15px; line-height: 1.55; }
.lead { max-width: 60ch; margin: 0 0 22px; font-size: 16.5px; line-height: 1.55; color: var(--muted); }
.facts { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 0; margin: 0; padding: 0; list-style: none;
  border-top: 1px solid var(--line); border-bottom: 1px solid var(--line); }
.facts li { margin: 0; padding: 16px 18px; font-size: 14px; line-height: 1.5; color: var(--muted); }
.facts li:first-child { padding-left: 0; }
.facts li:last-child { padding-right: 0; }
.facts li + li { border-left: 1px solid var(--line); }
.facts strong { display: block; margin-bottom: 5px; font-size: 15px; font-weight: 600; line-height: 1.35;
  letter-spacing: -0.01em; color: var(--text); }
.asks { display: flex; flex-wrap: wrap; align-items: flex-start; gap: 8px 10px; margin: 0 0 24px; padding: 0;
  list-style: none; }
.asks li { max-width: 100%; margin: 0; padding: 10px 15px; font-size: 14px; line-height: 1.45; color: var(--text);
  background: var(--inset); border-radius: 14px 14px 14px 4px; }
footer { margin-top: 24px; padding-top: 16px; font-size: 13px; line-height: 1.5; color: var(--muted);
  border-top: 1px solid var(--line); }
label { display: block; margin: 0 0 16px; font-size: 14px; font-weight: 600; }
input { display: block; width: 100%; margin-top: 6px; padding: 10px 12px; font: inherit; color: inherit;
  background: transparent; border: 1px solid var(--field); border-radius: 10px; }
input:not([type="checkbox"]):not([type="hidden"]) { min-height: 44px; }
input:focus-visible, button:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }
.check { display: flex; gap: 10px; align-items: flex-start; padding: 12px 14px; font-weight: 600; line-height: 1.45;
  background: var(--inset); border-radius: 10px; }
.check input { flex: none; width: 18px; height: 18px; margin: 2px 0 0; padding: 0; accent-color: var(--primary); }
button { width: 100%; min-height: 44px; margin: 6px 0 16px; padding: 11px 16px; font: inherit; font-weight: 600;
  cursor: pointer; color: #ffffff; background: var(--primary); border: 0; border-radius: 10px; }
button:hover { background: var(--primary-hover); }
button.quiet { margin: 0 0 16px; color: var(--text); background: transparent; border: 1px solid var(--field); }
button.quiet:hover { background: var(--inset); }
.links { display: flex; flex-wrap: wrap; gap: 0 16px; margin: 0; font-size: 13px; }
.links a { display: inline-flex; align-items: center; min-height: 44px; }
.error { padding: 10px 12px; color: var(--error); background: var(--error-bg); border-radius: 10px; }
.note { margin: 0 0 16px; font-size: 14px; line-height: 1.55; }
.operator { margin: 4px 0 14px; padding-top: 16px; font-size: 14px; line-height: 1.5; border-top: 1px solid var(--line); }
.returns { margin: 0 0 20px; padding: 12px 0; font-size: 14px; line-height: 1.5; color: var(--text);
  border-top: 1px solid var(--line); border-bottom: 1px solid var(--line); }
small { display: block; margin-top: 6px; font-size: 13px; font-weight: 400; color: var(--muted); }
ol { margin: 0 0 20px; padding-left: 22px; }
li { margin-bottom: 10px; }
li::marker { color: var(--ring); font-weight: 600; }
ol li { line-height: 1.55; }
ol li:first-child { margin-bottom: 16px; }
code { display: block; margin-top: 6px; padding: 10px 12px; overflow-wrap: anywhere; user-select: all;
  font: 13px/1.4 ui-monospace, SFMono-Regular, Menlo, monospace; color: var(--text); background: var(--inset);
  border: 1px solid var(--line); border-radius: 10px; }
pre { margin: 8px 0 0; padding: 10px 12px; overflow-x: auto; user-select: all; white-space: pre;
  font: 13px/1.45 ui-monospace, SFMono-Regular, Menlo, monospace; color: var(--text); background: var(--inset);
  border: 1px solid var(--line); border-radius: 10px; }
.apps { margin: 0 0 20px; border-top: 1px solid var(--line); }
.group { margin: 18px 0 8px; font-size: 14px; font-weight: 600; line-height: 1.4; color: var(--muted); }
.snippet { display: flex; align-items: flex-start; gap: 6px; margin-top: 6px; padding: 8px 8px 8px 12px;
  background: var(--inset); border-radius: 10px; }
.snippet code, .snippet pre { flex: 1; min-width: 0; margin: 0; background: none; border: 0; }
.snippet pre { padding: 6px 4px; }
.snippet-main { align-items: center; gap: 12px; margin-top: 10px; padding: 10px 10px 10px 16px;
  background: var(--accent-soft); border: 1.5px solid var(--accent-border); border-radius: 12px;
  box-shadow: 0 8px 22px -14px rgb(37 99 235 / 0.3); }
.snippet-main code { padding: 4px 0; font-size: 15px; font-weight: 600; line-height: 1.4; letter-spacing: -0.01em;
  color: var(--text); }
.copy { flex: none; display: grid; place-items: center; width: 44px; height: 44px; margin: 0; padding: 0;
  color: var(--muted); background: transparent; border: 0; border-radius: 8px; }
.copy:hover { color: var(--text); background: var(--card); }
.copy svg { width: 16px; height: 16px; }
.copy .ok, .copy.done .icon { display: none; }
.copy.done .ok { display: block; color: var(--ring); }
.snippet-main .copy { display: inline-flex; align-items: center; justify-content: center; gap: 7px; width: auto;
  height: auto; min-height: 44px; margin: 0; padding: 10px 16px; font-size: 14px; font-weight: 600; line-height: 1;
  white-space: nowrap; color: #ffffff; background: var(--primary); border: 0; border-radius: 8px; }
.snippet-main .copy:hover { color: #ffffff; background: var(--primary-hover); }
.snippet-main .copy svg { flex-shrink: 0; }
.snippet-main .copy.done .ok { color: #ffffff; }
.copy[hidden] { display: none; }
.sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
details { margin: 0; border-bottom: 1px solid var(--line); }
details.about { margin: 0 0 12px; border-top: 1px solid var(--line); }
.about ul { margin: 0; padding: 0 4px 0 20px; font-size: 14px; line-height: 1.55; color: var(--muted); }
summary { padding: 12px 0; font-size: 14px; font-weight: 600; line-height: 1.45; color: var(--text); cursor: pointer;
  list-style-position: inside; }
summary:hover { color: var(--link); }
summary::marker { color: var(--ring); }
summary:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; border-radius: 6px; }
details > .snippet { margin-top: 8px; }
details > p { margin: 0; font-size: 14px; line-height: 1.55; }
details > :last-child { margin-bottom: 14px; }
@media (max-width: 520px) {
  body { padding: 16px 12px 28px; }
  main, main.wide { margin-top: 0; padding: 22px 18px; }
  .brand { margin-bottom: 18px; }
  .lang a { padding: 0 5px; }
  h1, .wide h1 { font-size: 26px; line-height: 1.2; }
  .lead { margin-bottom: 18px; font-size: 15.5px; }
  h2 { margin: 22px 0 10px; font-size: 17px; }
  .facts { grid-template-columns: 1fr; }
  .facts li, .facts li:first-child, .facts li:last-child { padding: 13px 0; }
  .facts li + li { border-left: 0; border-top: 1px solid var(--line); }
  .snippet-main { flex-direction: column; align-items: stretch; gap: 10px; padding: 12px; }
  .snippet-main code { flex: 0 0 auto; padding: 2px 2px 0; font-size: 13.5px; }
  .snippet-main .copy { width: 100%; }
}
@media (prefers-reduced-motion: reduce) {
  * { scroll-behavior: auto; transition: none; animation: none; }
}
`;

/** What the front page tells search engines and link previews. The other pages are not for them. */
interface Listed {
  readonly description: string;
  /** The address of this page, and of the same page in each language. */
  readonly url: string;
  readonly alternates: Readonly<Record<Lang | 'default', string>>;
  /** An image for link previews, 1200 by 630. */
  readonly image: string;
  readonly siteName: string;
}

const LOCALE: Record<Lang, string> = { en: 'en_US', vi: 'vi_VN' };

function listedHead(lang: Lang, title: string, listed: Listed): string {
  const other: Lang = lang === 'en' ? 'vi' : 'en';
  return `<meta name="description" content="${escape(listed.description)}">
<link rel="canonical" href="${escape(listed.url)}">
<link rel="alternate" hreflang="en" href="${escape(listed.alternates.en)}">
<link rel="alternate" hreflang="vi" href="${escape(listed.alternates.vi)}">
<link rel="alternate" hreflang="x-default" href="${escape(listed.alternates.default)}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="${escape(listed.siteName)}">
<meta property="og:title" content="${escape(title)}">
<meta property="og:description" content="${escape(listed.description)}">
<meta property="og:url" content="${escape(listed.url)}">
<meta property="og:image" content="${escape(listed.image)}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="${escape(listed.siteName)}">
<meta property="og:locale" content="${LOCALE[lang]}">
<meta property="og:locale:alternate" content="${LOCALE[other]}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${escape(title)}">
<meta name="twitter:description" content="${escape(listed.description)}">
<meta name="twitter:image" content="${escape(listed.image)}">
`;
}

function page(
  lang: Lang,
  title: string,
  body: string,
  options: { listed?: Listed; wide?: boolean; script?: boolean } = {},
): string {
  return `<!doctype html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="${options.listed ? 'index, follow' : 'noindex'}">
<title>${escape(title)}</title>
${options.listed ? listedHead(lang, title, options.listed) : ''}<meta name="theme-color" content="#f8fafc" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="#0a0f1a" media="(prefers-color-scheme: dark)">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="icon" href="/favicon.ico" sizes="32x32">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<style>${STYLE}</style>
</head>
<body>
<main${options.wide ? ' class="wide"' : ''}>
${body}
</main>
${options.script ? `<script>${COPY_SCRIPT}</script>\n` : ''}</body>
</html>
`;
}

/** The mark and the name, at the top of every page. `extra` goes to the right of them. */
const brand = (extra = '') =>
  `<div class="brand"><img src="/favicon.svg" width="32" height="32" alt=""><span class="name">taiga-mcp</span>${extra}</div>`;

export interface LoginView {
  readonly lang: Lang;
  /**
   * Host name of the one Taiga people sign in to, e.g. "taiga.example.com". Without it, the
   * form asks each person for the address of their Taiga.
   */
  readonly fixedHost: string | undefined;
  /** What stands in the address field: a suggestion at first, then what the person typed. */
  readonly address?: string | undefined;
  /** The app asking for access, by the name it gave itself. */
  readonly app: string | undefined;
  /** Host the person is sent back to after signing in. */
  readonly returnsTo: string;
  /** The sealed authorization request, sent back with the form. */
  readonly request: string;
  /** Who runs this server, when they said so. */
  readonly operator?: Operator | undefined;
  /** Host of this server, to name it when nobody said who runs it. */
  readonly serverHost: string;
  readonly error?: LoginError | undefined;
  /** What was typed before, so a wrong password does not empty the form. */
  readonly username?: string | undefined;
  /** Offer the box that allows changes. */
  readonly mayWrite?: boolean;
  /** The box was ticked before, so a wrong password does not untick it. */
  readonly write?: boolean;
}

const REPOSITORY = 'https://github.com/kiet0807/taiga-mcp';

/** Who is asking for the password, in one line. */
function runBy(lang: Lang, operator: Operator | undefined, serverHost: string): string {
  const t = TEXT[lang];
  if (operator === undefined) return `${escape(t.runByUnknown(serverHost))} ${escape(t.notTaiga)}`;
  const name = `<strong>${escape(operator.name)}</strong>`;
  const who =
    operator.url === undefined ? name : `<a href="${escape(operator.url)}" rel="noreferrer">${name}</a>`;
  return `${escape(t.runBy)} ${who}${lang === 'vi' ? ' vận hành' : ''}. ${escape(t.notTaiga)}`;
}

export function loginPage(view: LoginView): string {
  const t = TEXT[view.lang];
  const app = view.app ?? t.anApp;
  const hostname = view.returnsTo.replace(/:\d+$/, '');
  const returns = ['localhost', '127.0.0.1', '[::1]'].includes(hostname)
    ? t.returnsLocal
    : t.returnsTo(view.returnsTo);
  const asksAddress = view.fixedHost === undefined;
  const address = view.address ?? '';
  // The cursor starts in the first field that still needs typing.
  const focusAddress = asksAddress && address === '';
  const addressField = `<label>${escape(t.address)}
<input name="address" inputmode="url" autocomplete="url" autocapitalize="none" spellcheck="false" required placeholder="https://taiga.example.com"${focusAddress ? ' autofocus' : ''} value="${escape(address)}">
<small>${escape(t.addressHint)}</small>
</label>
`;
  return page(
    view.lang,
    t.signInTitle,
    `${brand()}
<h1>${escape(t.signInTitle)}</h1>
<p>${escape(
      view.mayWrite
        ? view.fixedHost === undefined
          ? t.wantsWriteAny(app)
          : t.wantsWrite(app, view.fixedHost)
        : view.fixedHost === undefined
          ? t.wantsAny(app)
          : t.wants(app, view.fixedHost),
    )}</p>
<p class="returns">${escape(returns)} ${escape(t.onlyIfYou)}</p>
${view.error ? `<p class="error" role="alert">${escape(t[view.error])}</p>` : ''}
<form method="post" action="/login">
<input type="hidden" name="request" value="${escape(view.request)}">
${asksAddress ? addressField : ''}<label>${escape(t.username)}
<input name="username" autocomplete="username" autocapitalize="none" spellcheck="false" required${focusAddress ? '' : ' autofocus'} value="${escape(view.username ?? '')}">
</label>
<label>${escape(t.password)}
<input name="password" type="password" autocomplete="current-password" required>
</label>
${
  view.mayWrite
    ? `<label class="check"><input type="checkbox" name="write"${view.write ? ' checked' : ''}><span>${escape(t.allowWrite)}<small>${escape(t.allowWriteHint)}</small></span></label>
`
    : ''
}<button type="submit">${escape(t.submit)}</button>
</form>
<form method="post" action="/login/cancel">
<input type="hidden" name="request" value="${escape(view.request)}">
<button type="submit" class="quiet">${escape(t.cancel)}</button>
</form>
<p class="note operator">${runBy(view.lang, view.operator, view.serverHost)}</p>
<details class="about"><summary>${escape(t.about)}</summary>
<ul>
${t.aboutPoints.map((point) => `<li>${escape(point)}</li>`).join('\n')}
</ul>
</details>
<p class="links"><a href="${REPOSITORY}" rel="noreferrer">${escape(t.sourceCode)}</a><a href="${REPOSITORY}/blob/main/SECURITY.md" rel="noreferrer">${escape(t.security)}</a><a href="${REPOSITORY}#setup" rel="noreferrer">${escape(t.selfHost)}</a></p>`,
  );
}

export function expiredPage(lang: Lang): string {
  const t = TEXT[lang];
  return page(
    lang,
    t.expiredTitle,
    `${brand()}\n<h1>${escape(t.expiredTitle)}</h1>\n<p>${escape(t.expiredBody)}</p>`,
  );
}

/**
 * How to add the server in AI apps other than Claude, each as a closed section: what to do,
 * and the command or configuration to copy, with this server's address already in it.
 */
function otherApps(t: (typeof TEXT)[Lang], mcpUrl: string): string {
  const how = t.howTo;
  const json = (value: unknown) => JSON.stringify(value, null, 2);
  type App = readonly [name: string, what: string, copy?: string];
  const web: readonly App[] = [
    ['Claude', how.claude],
    ['ChatGPT', how.chatgpt],
    ['Le Chat (Mistral)', how.lechat],
    ['Perplexity', how.perplexity],
  ];
  const tools: readonly App[] = [
    ['Claude Code', how.claudeCode, `claude mcp add --transport http taiga ${mcpUrl}`],
    ['VS Code (GitHub Copilot)', how.vscode, json({ servers: { taiga: { type: 'http', url: mcpUrl } } })],
    ['Cursor', how.cursor, json({ mcpServers: { taiga: { url: mcpUrl } } })],
    ['Windsurf', how.windsurf, json({ mcpServers: { taiga: { serverUrl: mcpUrl } } })],
    ['Gemini CLI', how.gemini, json({ mcpServers: { taiga: { httpUrl: mcpUrl } } })],
    ['Codex CLI', how.codex, `codex mcp add taiga --url ${mcpUrl}\ncodex mcp login taiga`],
    [how.otherName, how.other],
  ];
  let n = 0;
  const details = (apps: readonly App[]) =>
    apps
      .map(([name, what, copy]) => {
        n += 1;
        return `<details><summary>${escape(name)}</summary><p>${escape(what)}</p>${copy === undefined ? '' : snippet('pre', `copy-${n}`, copy, t.copy)}</details>`;
      })
      .join('\n');
  return `<h3 class="group">${escape(t.webApps)}</h3>
<div class="apps">
${details(web)}
</div>
<h3 class="group">${escape(t.toolApps)}</h3>
<div class="apps">
${details(tools)}
</div>`;
}

/** Who made this, for the foot of the front page. */
const AUTHOR = { name: 'Kiet Nguyen', url: 'https://kietnguyen.io.vn' } as const;

/**
 * The front page: what this is, how to connect, and what to ask. It is the one page meant to be
 * found, so it carries a description and a preview image. `fixedHost` as in the sign-in page;
 * `publicUrl` is the address of this server, `chosen` the language picked with `?lang=`, if any.
 */
export function homePage(
  lang: Lang,
  fixedHost: string | undefined,
  publicUrl: URL,
  chosen?: Lang | undefined,
  /** The server offers changes to whoever allows them at sign-in. */
  allowWrites = false,
): string {
  const t = TEXT[lang];
  const facts = allowWrites ? [t.writeFact, ...t.facts.slice(1)] : t.facts;
  const examples = allowWrites ? [...t.examples, t.writeExample] : t.examples;
  const at = (path: string) => new URL(path, publicUrl).href;
  const [copy, add, signIn, ask] = t.steps;
  const steps = [add, fixedHost === undefined ? t.signInStepAny : signIn, ask];
  const language = (code: Lang, label: string) =>
    `<a href="/?lang=${code}" hreflang="${code}" lang="${code}"${code === lang ? ' aria-current="true"' : ''}>${label}</a>`;
  return page(
    lang,
    t.pageTitle,
    `${brand(`<nav class="lang" aria-label="Language">${language('en', 'English')}${language('vi', 'Tiếng Việt')}</nav>`)}
<h1>${escape(t.homeTitle)}</h1>
<p class="lead">${escape(fixedHost === undefined ? t.homeLeadAny : t.homeLead(fixedHost))}</p>
<ul class="facts">
${facts.map(([name, what]) => `<li><strong>${escape(name)}</strong>${escape(what)}</li>`).join('\n')}
</ul>
<h2>${escape(t.connect)}</h2>
<ol>
<li>${escape(copy)}${snippet('code', 'copy-address', at('/mcp'), t.copy, true)}</li>
${steps.map((step) => `<li>${escape(step)}</li>`).join('\n')}
</ol>
<h2>${escape(t.asks)}</h2>
<ul class="asks">
${examples.map((example) => `<li>${escape(example)}</li>`).join('\n')}
</ul>
<h2>${escape(t.otherApps)}</h2>
<p class="note">${escape(t.otherAppsLead)}</p>
${otherApps(t, at('/mcp'))}
<p id="copy-status" class="sr-only" role="status" data-done="${escape(t.copied)}"></p>
<footer>taiga-mcp ${escape(SERVER_INFO.version)} · ${escape(t.builtBy)} <a href="${AUTHOR.url}" rel="author">${AUTHOR.name}</a></footer>`,
    {
      wide: true,
      script: true,
      listed: {
        description: allowWrites ? t.descriptionWrite : t.description,
        url: at(chosen === undefined ? '/' : `/?lang=${chosen}`),
        alternates: { en: at('/?lang=en'), vi: at('/?lang=vi'), default: at('/') },
        image: at('/og.png'),
        siteName: t.homeTitle,
      },
    },
  );
}
