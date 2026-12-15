# Chat Copilot

Trợ lý AI gợi ý và hỗ trợ trả lời tin nhắn đa nền tảng (**Facebook Messenger Web**, **Zalo Web**, và dễ mở rộng sang Telegram / WhatsApp Web / Discord) dành cho tài khoản cá nhân thông qua **Chrome Extension (Manifest V3)** và **Server cục bộ (`127.0.0.1`)**.

---

## Điểm nổi bật & nguyên tắc an toàn

- **Miễn phí 100% (`0đ`):** Không cần thuê server. Mỗi người dùng tự tạo API key miễn phí từ **Google AI Studio (Gemini)**, **Groq**, hoặc chạy offline với **Ollama**.
- **Riêng tư tuyệt đối:** Không dùng headless browser, không trích xuất cookie, không gọi API ngầm của Facebook/Zalo. API key chỉ lưu cục bộ trong SQLite trên máy bạn (`127.0.0.1:3847`), không nhúng vào trình duyệt.
- **An toàn mặc định (`draft`):** Mặc định chỉ gợi ý bản nháp để bạn bấm **Chèn vào ô chat** / **Gửi**. Chế độ **Tự động (`auto`)** chỉ chạy khi bạn bật whitelist cho từng cuộc trò chuyện, có debounce `5000ms` gom tin liên tiếp, chặn tự trả lời tin của chính mình, giới hạn tần suất (rate limit) và tự tạm dừng khi bạn đang gõ.
- **Xưng hô tiếng Việt tự nhiên:** Tùy biến riêng cho từng người (`mình/bạn`, `anh/em`, `em/anh`, `tôi/bạn` hoặc tùy chỉnh), mối quan hệ, giọng điệu và model AI riêng cho từng cuộc trò chuyện.

---

## Cách 1: Dành cho người dùng phổ thông (Không cần cài Node.js / pnpm / code)

> Khi chủ repo phát hành một bản tag `v*` trên GitHub, GitHub Actions tự động đóng gói bản chạy sẵn tại mục **Releases** ở cột phải trang GitHub.

### Bước 1: Tải và giải nén
1. Vào mục **Releases** của repo GitHub này, tải file **`chat-copilot-windows-portable.zip`**.
2. Giải nén vào một thư mục cố định (ví dụ `D:\ChatCopilot`).

### Bước 2: Bật ứng dụng nền cục bộ
1. Mở thư mục vừa giải nén, nhấp đúp file **`Start-ChatCopilot.bat`**.
2. Khi cửa sổ hiện `Server listening at http://127.0.0.1:3847` là thành công. **Giữ cửa sổ này mở** trong suốt lúc sử dụng.

### Bước 3: Cài Extension lên Chrome / Edge / Cốc Cốc
1. Mở trình duyệt và truy cập `chrome://extensions/`.
2. Bật công tắc **Developer mode** (Chế độ dành cho nhà phát triển) ở góc trên bên phải.
3. Bấm **Load unpacked** (Tải tiện ích đã giải nén) -> chọn thư mục **`extension`** nằm bên trong thư mục vừa giải nén.
4. Bấm biểu tượng mảnh ghép trên thanh công cụ trình duyệt và ghim **Chat Copilot** lên thanh công cụ.

### Bước 4: Lấy API Key AI miễn phí & kích hoạt
1. Mở [Messenger Web](https://www.messenger.com/), [Facebook Messages](https://www.facebook.com/messages/) hoặc [Zalo Web](https://chat.zalo.me/).
2. Bấm icon **Chat Copilot** để mở Side Panel, chuyển sang tab **Provider & Model**.
3. Chọn **1 trong 2** nhà cung cấp miễn phí (không cần thẻ tín dụng):
   - **Google Gemini (Khuyên dùng cho tiếng Việt):**
     1. Truy cập [Google AI Studio API Keys](https://aistudio.google.com/apikey) và đăng nhập Google.
     2. Bấm **Create API key** -> copy key.
     3. Trong tab **Provider & Model**, ở mục **Cấu hình chi tiết provider** chọn **Google Gemini**, dán key vào **API Key mới**.
     4. Ở mục **Provider mặc định** chọn **Google Gemini**, bấm **Lưu cài đặt LLM**, rồi bấm **Quét danh sách model** -> chọn **`gemini-3.8-flash`** (hoặc **`gemini-3.5-flash-lite`** nếu chat dồn dập nhiều tin) -> bấm **Lưu cài đặt LLM** lần nữa.
   - **Groq (Siêu nhanh, hạn mức/phút cao):**
     1. Truy cập [Groq Console Keys](https://console.groq.com/keys) -> tạo key.
     2. Chọn provider **Groq**, dán key, chọn model **`llama-3.3-70b-versatile`** và bấm **Lưu cài đặt LLM**.

*(Dữ liệu cấu hình và API key được lưu tại `%LOCALAPPDATA%\ChatCopilot\chat-copilot.sqlite` nên khi tải bản cập nhật mới sẽ không bị mất.)*

---

## Hướng dẫn sử dụng hằng ngày

1. Mở một cuộc trò chuyện trên Messenger Web hoặc Zalo Web.
2. Trong tab **Trợ lý cuộc trò chuyện**:
   - **Chế độ phản hồi:**
     - **Tắt (`off`):** Không tạo gợi ý cho cuộc trò chuyện này.
     - **Nháp (`draft` - mặc định):** Tạo câu trả lời mẫu; bạn kiểm tra lại rồi bấm **Chèn vào ô chat** hoặc **Gửi**.
     - **Tự động (`auto`):** Phải tích thêm ô **whitelist tự động gửi**. Chỉ kích hoạt với tin nhắn mới gửi tới sau khi bật, sau 5 giây gom tin liên tiếp, và tự dừng nếu bạn đang gõ hoặc ô chat đang có chữ.
   - **Xưng hô, giọng điệu & model riêng:** Chọn cặp xưng hô, mối quan hệ, giọng điệu, ghi chú riêng (ví dụ: *"Nếu đối phương giận hoặc hẹn lịch cụ thể thì đặt confidence < 0.6 để mình tự trả lời"*), rồi bấm **Lưu hồ sơ liên hệ**.

---

## Xử lý lỗi thường gặp

| Hiện tượng | Cách khắc phục |
| :--- | :--- |
| Side Panel báo **Server Offline** | Kiểm tra đã mở `Start-ChatCopilot.bat` chưa; thử truy cập `http://127.0.0.1:3847/health` trên trình duyệt xem có trả `{"ok":true,...}` không. |
| Lỗi `404 models/... is not found` | Vào tab **Provider & Model**, bấm **Quét danh sách model**, chọn model thuộc đúng provider đang dùng (ví dụ `gemini-3.8-flash` cho Google Gemini) rồi bấm **Lưu cài đặt LLM**. |
| Lỗi `429 RESOURCE_EXHAUSTED` | Đã chạm giới hạn lượt/phút của gói miễn phí; chờ ~30–60 giây hoặc đổi sang `gemini-3.5-flash-lite` / **Groq**. |
| Mở từ trang chủ Facebook rồi bấm sang Messenger không nhận diện | Nhấn **F5** một lần trên tab Messenger (hoặc Reload lại extension trong `chrome://extensions/`). |
| Cập nhật bản extension mới | Giải nén bản mới (hoặc chạy `pnpm build`), vào `chrome://extensions/` bấm nút **Reload (↻)** trên thẻ **Chat Copilot**, sau đó **F5** lại tab Messenger/Zalo. |

---

## Cách 2: Dành cho lập trình viên (Chạy & phát triển từ mã nguồn)

### Yêu cầu
- **Node.js >= 22** (sử dụng `node:sqlite` tích hợp sẵn, không cần C++ build tools)
- **pnpm 9.x** (`npm install -g pnpm@9.15.0`)

### Cài đặt & chạy
```powershell
git clone <url-repo-cua-ban>
cd chat-copilot
pnpm install
pnpm build
pnpm test
```

Khởi chạy server cục bộ:
```powershell
pnpm --filter @chat-copilot/server start
```
Sau đó mở `chrome://extensions/` -> **Load unpacked** -> chọn `apps/extension/dist`.

### Cấu trúc monorepo

```text
chat-copilot/
├── .agent/rules/architecture.md     # Quy ước kiến trúc Ports & Adapters & bảo mật
├── .github/workflows/ci-release.yml # CI kiểm tra build/test và tự tạo Release ZIP khi gắn tag v*
├── apps/
│   ├── server/                      # Fastify + node:sqlite local server (127.0.0.1:3847)
│   └── extension/                   # Chrome Extension Manifest V3 (React + Vite + Side Panel)
├── packages/
│   ├── core/                        # Domain models, Zod schemas, MessageDebouncer, PromptBuilder, SafetyGuard
│   ├── llm-router/                  # ModelRouter, OpenAI-compatible, Gemini, Anthropic adapters
│   ├── dom-utils/                   # Selector fallback resolver, contenteditable/Lexical composer, MutationObserver
│   └── adapters/
│       ├── mock-chat/               # Bộ giả lập hội thoại tiếng Việt cho test
│       ├── messenger-web/           # Adapter Facebook Messenger Web
│       └── zalo-web/                # Adapter Zalo Web
├── docs/adding-platform-adapter.md  # Hướng dẫn thêm nền tảng chat mới (1 package + 1 dòng đăng ký)
└── scripts/build-release.mjs        # Đóng gói bản Windows portable & extension ZIP cho GitHub Releases
```

---

## Hướng dẫn phát hành bản mới lên GitHub (Tự động tạo file cài đặt cho người dùng)

Repo đã cấu hình sẵn [ci-release.yml](.github/workflows/ci-release.yml). Khi bạn đẩy tag phiên bản mới lên GitHub:

```powershell
git tag v0.1.0
git push origin main --tags
```

GitHub Actions sẽ tự động chạy kiểm thử trên Ubuntu và build 2 file cài đặt (`chat-copilot-windows-portable.zip` và `chat-copilot-extension.zip`) trên runner Windows rồi đăng thẳng lên mục **Releases** — bạn không cần nén hay đẩy file `.zip` thủ công từ máy cá nhân.
