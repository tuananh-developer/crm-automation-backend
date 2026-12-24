# AI CRM Automation System — Backend Service

<p align="center">
  <img src="https://nestjs.com/img/logo-small.svg" width="100" alt="NestJS Logo" />
</p>

<p align="center">
  <b>Hệ thống Backend cho Nền tảng Tự động hóa CRM ứng dụng Trí tuệ Nhân tạo</b><br>
  Xây dựng trên nền tảng <b>NestJS</b>, <b>Clean Architecture</b>, <b>TypeORM</b>, <b>PostgreSQL</b>, <b>RabbitMQ</b> và tích hợp tự động hóa qua <b>n8n & multi-provider AI</b>.
</p>

---

## 📌 1. Giới thiệu tổng quan

**CRM Automation Backend** là dịch vụ lõi chịu trách nhiệm quản trị toàn bộ dữ liệu khách hàng tiềm năng (Leads), khách hàng chính thức (Customers), luồng xử lý phân tích AI (Đánh giá sơ bộ, Làm giàu dữ liệu, Chấm điểm tiềm năng), chuỗi kịch bản chăm sóc khách hàng tự động (Follow-up Cadences), hộp thư duyệt xét con người (Human-in-the-loop Review) và tác vụ dọn dẹp dữ liệu thông minh (AI CRM Data Cleaning Agent).

---

## 🚀 2. Công nghệ cốt lõi

- **Framework**: [NestJS 12](https://nestjs.com/) (Node.js >= 20, TypeScript 5, Express platform).
- **Kiến trúc**: Clean Architecture, Phân tầng Controllers $\rightarrow$ Services $\rightarrow$ Mappers/DTOs $\rightarrow$ Dedicated Interfaces $\rightarrow$ TypeORM Entities.
- **Cơ sở dữ liệu**: PostgreSQL 18, [TypeORM](https://typeorm.io/) với Migration có khả năng Revert & Seed script tự động hóa.
- **Message Broker & Event-Driven**: RabbitMQ 4.3 (AMQP connection manager) phục vụ bắn sự kiện bất đồng bộ (`lead.created`, `lead.qualified`, v.v.).
- **Workflow & AI Engine**: [n8n](https://n8n.io/) tích hợp nhiều AI provider qua một cấu hình dùng chung (OpenRouter, OpenAI, Gemini, DeepSeek, Anthropic và OpenAI-compatible endpoints).
- **Bảo mật & Phân quyền**: JWT Token, Passport JWT Strategy, Bcrypt Password Hashing, RBAC Role Guards (`ADMIN`, `SALES`).
- **Tài liệu API**: [Swagger OpenAPI](https://swagger.io/) (`/api/docs`).
- **Kiểm thử**: Jest (Node ESM VM modules); unit specs nằm trong `src/`, E2E specs dùng cấu hình `test/jest-e2e.json`. Trạng thái pass phải được xác nhận bằng CI của commit đang xét, không suy ra từ số lượng test cũ.

- **Scope và API contract**: SRS/UC/API/workflow contract trong `docs/01`–`docs/13` là nguồn đặc tả. README mô tả tổng quan và không thay thế acceptance checklist.

- **APM & Observability**: [NestJS Observe](https://github.com/nestjs/observe) (`@nestjs/observe`) cho distributed traces, lỗi và runtime telemetry.

### Cấu hình NestJS Observe

Thiết lập `OBSERVE_APP_KEY` và `OBSERVE_APP_SECRET` trong secret manager của môi trường production. Không commit credential thật. Observe chỉ được bật khi `NODE_ENV=production`; cấu hình hai biến này trong môi trường development mặc định không bật telemetry. Service được đăng ký với ID `crm-automation-backend`; khi nhận `SIGTERM`, Nest shutdown hooks cho phép SDK flush telemetry còn trong buffer.

Sau khi deploy với credential hợp lệ, gửi một request đến health endpoint (`GET /api/v1/health`) và kiểm tra service/traces trong Observe dashboard. Chỉ coi integration là hoạt động sau khi xác nhận telemetry được nhận và shutdown flush thành công.

User management routes are protected by JWT and Admin role checks. Sales assignment pickers use the limited `GET /api/v1/users/assignees` response; Admin account changes are audited. Public registration always receives the Sales role.

---

## 🎯 3. Application Use Cases (UC01–UC12)

Phạm vi sản phẩm được định nghĩa trong [SRS](docs/01_SRS_REQUIREMENTS_BASELINE.md) và [Use Case catalogue](docs/02_USE_CASES_UC01_UC12.md). UC01–UC12 là mã Use Case của ứng dụng; 15 workflow n8n chỉ dùng mã WF01–WF15. Không dùng mã UC hoặc tiền tố T12 để đặt tên workflow.

| Mã | Chức năng | Module Backend | Ranh giới nghiệp vụ |
| :--- | :--- | :--- | :--- |
| **UC01** | Lead Management | `leads` | Backend quản lý Lead CRUD, nguồn, ownership và audit. |
| **UC02** | AI Lead Qualification | `lead-intelligence`, `review` | Backend lưu kết quả và quyết định tạo/reuse ReviewTask theo ngưỡng confidence. |
| **UC03** | AI Lead Enrichment | `lead-intelligence` | Lưu enrichment history và provenance. Mock adapter hiện chỉ dành cho development/test; chưa phải provider production. |
| **UC04** | AI Lead Scoring | `lead-intelligence` | Backend sở hữu điểm 0–100 và nhãn HOT/WARM/COLD. |
| **UC05** | Follow-up Enrollment | `follow-up` | Quản lý sequence, steps, enrollment và lịch thực thi; không trực tiếp gửi email. |
| **UC06** | Follow-up Execution | `follow-up`, `communication` | Backend sở hữu payload, SMTP delivery, idempotency, retry và trạng thái UNKNOWN. |
| **UC07** | Human-in-the-Loop Review | `review`, `notifications` | Quản lý ReviewTask, phân công, quyết định và audit. |
| **UC08** | Lead-to-Customer Conversion | `leads`, `customers` | Chuyển đổi transactionally, giữ liên kết nguồn và audit. |
| **UC09** | Customer Segmentation | `customers` | Backend Rule Engine là nguồn membership chính thức. |
| **UC10** | AI CRM Data Cleaning | `data-cleaning` | n8n đề xuất; backend revalidate và thực hiện các thay đổi được phép/duyệt. |
| **UC11** | Dashboard | dashboard/read models | Giao diện có dashboard cơ bản; canonical dashboard read-model APIs trong SRS/API contract vẫn cần được hoàn thiện trước khi coi toàn bộ UC11 đã nghiệm thu. |
| **UC12** | User Management | `users`, `auth` | API quản trị Admin có RBAC; Sales chỉ truy cập danh sách assignee tối thiểu. |

### 15 Topic 12 automation workflows

| Workflow | Chức năng |
| :--- | :--- |
| WF01 | Lead Qualification |
| WF02 | Lead Enrichment |
| WF03 | Lead Scoring |
| WF04 | Follow-up Execution |
| WF05 | Customer 360 |
| WF06 | Churn Monitoring |
| WF07 | Customer Segmentation |
| WF08 | Data Cleaning |
| WF09 | Conversation Summarizer |
| WF10 | Next Best Action |
| WF11 | Sales Meeting |
| WF12 | Quote & Proposal |
| WF13 | Renewal Management |
| WF14 | Customer Feedback |
| WF15 | Account Management / Health |

Workflow ownership, trigger, input/output và API boundary được quản lý tại [Workflow Catalog](docs/04_WORKFLOW_CATALOG_AND_BOUNDARIES.md). Một file JSON hoặc unit test cấu trúc không chứng minh n8n import/execute thành công; trạng thái nghiệm thu phải theo [N8N Runtime Acceptance](docs/N8N_RUNTIME_ACCEPTANCE.md) và [Acceptance Checklist](docs/12_ACCEPTANCE_CHECKLIST.md).

---

## 📁 4. Cấu trúc thư mục dự án

```text
crm-automation-backend/
├── docs/                      # SRS, use cases, API/event contracts, workflow specs and acceptance
│   └── diagrams/              # PlantUML domain, ERD, activity and sequence diagrams
├── integrations/n8n/
│   ├── workflows/             # Exported business workflows and shared error handler
│   └── fixtures/              # Synthetic request/event fixtures for disposable tests
├── deploy/                    # EC2/Compose/Caddy/SSM/Tailscale deployment assets
├── src/
│   ├── common/                # Guards, pipes, decorators, filters and shared DTOs
│   ├── config/                # Environment, PostgreSQL TLS and application configuration
│   ├── database/
│   │   ├── migrations/        # Versioned, reversible TypeORM schema migrations
│   │   └── seeds/             # Development/demo seed data
│   ├── infrastructure/rabbitmq/ # Broker, queues, outbox and dispatch support
│   ├── modules/
│   │   ├── audit/             # AuditLog
│   │   ├── auth/, users/      # JWT authentication, RBAC and user administration
│   │   ├── leads/             # Leads, sources and interactions
│   │   ├── lead-intelligence/ # Qualification, enrichment and scoring
│   │   ├── follow-up/, communication/ # Cadences, execution and backend-owned email delivery
│   │   ├── customers/         # Customer 360 context, churn, health and segmentation
│   │   ├── review/, notifications/ # Human review and notification inbox
│   │   ├── data-cleaning/     # UC10 scan, findings and safe apply
│   │   ├── feedback/          # Customer feedback classification and escalation
│   │   ├── renewal/           # Contracts, renewal drafts, approval and delivery policy
│   │   ├── t12-workflows/     # WF05, WF09–WF14 workflow domain services
│   │   └── workflow/          # WorkflowRun correlation and execution state
│   ├── app.module.ts
│   ├── data-source.ts         # Canonical TypeORM migration DataSource
│   └── main.ts                # Bootstrap, Swagger and global validation
├── test/                      # Disposable-database E2E and migration tests
├── docker-compose.yml         # Local PostgreSQL, RabbitMQ and n8n
├── package.json
└── tsconfig.json
```

---

## 🛠️ 5. Yêu cầu môi trường & Cài đặt

### Yêu cầu tiên quyết:
- **Node.js**: `>= 20.x`
- **Package Manager**: `pnpm` (khuyên dùng `>= 9.x`)
- **Docker & Docker Compose**: Để chạy cụm PostgreSQL, RabbitMQ và n8n cục bộ

### Bước 1: Cấu hình các file môi trường local
Tạo hai file môi trường từ template:
```bash
cp .env.example .env
cp .env.n8n.example .env.n8n
```

- `.env` chứa cấu hình backend và AI provider dùng chung (`AI_PROVIDER`, `AI_MODEL`, `AI_BASE_URL`, API keys), cùng các giá trị được backend sử dụng như `N8N_BASE_URL` và `N8N_API_KEY`.
- `.env.n8n` chứa cấu hình riêng của n8n, task runner, URL backend nội bộ và Public API key dùng để sync. Không khai báo lại AI keys trong file này; `.env` ở root là nguồn cấu hình AI duy nhất.
- Dùng `./scripts/compose.sh` thay cho `docker compose` trực tiếp. Wrapper truyền tường minh cả `.env` và `.env.n8n` cho Docker Compose.
- Tạo `N8N_RUNNERS_AUTH_TOKEN` bằng `openssl rand -hex 32`. Với instance n8n đã có dữ liệu, giữ nguyên `N8N_ENCRYPTION_KEY` đang dùng; không thay bằng key mới.

> [!IMPORTANT]
> `.env.n8n` đã được Git ignore. Không commit hoặc gửi nội dung file này. `N8N_API_KEY` là secret dùng chung giữa backend và n8n nên vẫn nằm trong `.env`.

### Bước 2: Khởi động Hạ tầng Docker (Local Stack)
```bash
# Khởi động cụm PostgreSQL, RabbitMQ và n8n
# Wrapper automatically loads .env and .env.n8n.
./scripts/compose.sh up -d
```
Trạng thái các container sau khi khởi động:
- **PostgreSQL 18**: `localhost:5432` (`crm_postgres`)
- **RabbitMQ Management**: `http://localhost:15672`
- **RabbitMQ AMQP**: `amqp://localhost:5672`
- **n8n Workflow Automation**: `http://localhost:5678`

### Bước 3: Cài đặt Dependencies
```bash
pnpm install
```

#### PostgreSQL TLS configuration

Both the NestJS runtime connection and the TypeORM migration CLI use the same PostgreSQL SSL configuration helper. SSL-related query parameters in `DATABASE_URL` (`ssl`, `sslmode`, `sslrootcert`, `sslcert`, and `sslkey`) are extracted before the URL is passed to node-postgres, preventing them from replacing the explicit TLS options. Other query parameters, such as `application_name` and `channel_binding`, are preserved.

When TLS is enabled, certificate-chain and hostname verification remain enabled. `sslrootcert`, `sslcert`, and `sslkey` may contain file paths; alternatively, `DB_SSL_CA` accepts PEM-encoded CA certificate content. Set `DB_SSL=true` for a custom database host that requires TLS but does not advertise it through the URL.

### Follow-up Email Delivery (UC06)

The backend owns SMTP delivery. The n8n workflow only forwards the persisted execution ID to the internal Communication endpoint; it must not contain SMTP credentials or recipient/message content.

**Template ownership and updates:** Follow-up email templates are stored on backend `FollowUpStep` records in `subjectTemplate` and `contentTemplate`, not in n8n. Create or update a step through the authenticated follow-up API; update an existing template with `PATCH /api/v1/follow-ups/sequences/:sequenceId/steps/:stepId`, supplying `subjectTemplate` and/or `contentTemplate`. NestJS renders these templates with CRM variables and persists the rendered recipient, subject and message in `FollowUpExecution.requestPayload` before dispatch. Updating a step does not rewrite payloads already persisted for existing executions; the new template applies when a later execution payload is created. Changes to the shared HTML wrapper or rendering rules belong in the backend Communication/Follow-up code, not in the n8n export.

Configure these values in the **backend** environment:

| Variable | Purpose |
| --- | --- |
| `SMTP_HOST` | SMTP server hostname |
| `SMTP_PORT` | SMTP port (commonly `587` for STARTTLS or `465` for implicit TLS) |
| `SMTP_SECURE` | `true` for implicit TLS; `false` for STARTTLS |
| `SMTP_FROM_EMAIL` | Sender address |
| `SMTP_USER` / `SMTP_PASS` | SMTP authentication credentials |
| `N8N_API_KEY` | Shared secret used by the backend to call the protected n8n webhook |

Configure the same `N8N_API_KEY` in the n8n runtime environment, and set `BACKEND_INTERNAL_URL` there to a URL reachable from the n8n process. Import `integrations/n8n/workflows/uc06-follow-up-execution.json` after configuring those variables. Do not commit actual credentials.

**Channel support:** active `EMAIL / SEND_EMAIL` steps are the only supported delivery action in this release. Creating/updating an active step or enrolling into a sequence with unsupported active actions is rejected. Legacy scheduled steps for unsupported channels are marked `SKIPPED`; the enrollment advances to the next step or completes.

**Retry and duplicate-send safety:** definite retryable failures are bounded to four delivery attempts, with follow-up delays of 1, 5, and 15 minutes. A timeout, connection reset, or lost acknowledgement can mean the SMTP server accepted the message even when the backend did not receive confirmation. Such deliveries are marked `UNKNOWN` and are not automatically resent. Check the SMTP provider's delivery logs before any operator-led reconciliation; do not blindly reset an `UNKNOWN` delivery to a retryable state.

### Bước 4: Chạy Migration & Nạp dữ liệu mẫu
```bash
# 1. Áp dụng toàn bộ migrations vào cơ sở dữ liệu
pnpm migration:run

# 2. Nạp dữ liệu mẫu chuẩn hóa 18 bảng cho đồ án demo
pnpm seed:fresh
```

### Bước 5: Khởi động Backend Service
```bash
# Chế độ phát triển (Live reload)
pnpm start:dev
```
- **Backend API**: `http://localhost:3000`
- **Swagger OpenAPI Docs**: [http://localhost:3000/api/docs](http://localhost:3000/api/docs)

---

## 🧪 6. Kiểm thử & Đảm bảo chất lượng

```bash
# 1. Chạy toàn bộ unit tests (số lượng thay đổi theo từng commit)
pnpm test

# 2. Chạy bộ E2E với PostgreSQL test database riêng
pnpm test:e2e

# 3. Kiểm tra và tự động sửa định dạng code (ESLint)
pnpm lint

# 4. Kiểm tra biên dịch TypeScript toàn dự án
pnpm build
```

---

## 📄 7. Bản quyền & Giấy phép
Dự án được phát triển phục vụ đồ án môn học / giải pháp tự động hóa CRM ứng dụng Trí tuệ Nhân tạo.
