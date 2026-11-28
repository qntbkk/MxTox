# Technical Requirements Specification (TRS): MyApp

Document id: MYAPP-TRS-001

## 1. Platform
| Item | Value |
|---|---|
| Mendix version | 11.12.6 |
| Database for local run | HSQLDB (built in) or PostgreSQL |
| Target deployment | Local demo / Mendix Cloud / on-prem (no deployment is done by the agent) |
| Marketplace modules allowed | e.g. Atlas Core, Data Widgets, Charts (only those listed) |

## 2. Integrations
One row per external system. Put sample requests and responses (JSON/XML) in this folder.
| Id | System | Direction | Protocol | Endpoint (dev) | Auth | Contract file |
|---|---|---|---|---|---|---|
| INT-01 | e.g. Scoring service | outbound | REST JSON | http://127.0.0.1:8085/api/v1 | API key header | INT-01-openapi.yaml |

For each integration: timeouts, retry behaviour, what the user sees when the system is down.

## 3. Data
- Volumes: e.g. 10,000 tickets per year
- Initial data: files in `06-data/` and how to load them (startup, admin upload)
- Retention and archiving
- Personal data (GDPR): which attributes, masking, deletion

## 4. Security
- Security level: Production
- Authentication: local accounts (demo) / SSO (state the identity provider; the agent only prepares it)
- Demo users and roles for testing (passwords are set locally, never in this document)

## 5. Non-functional requirements
| Id | Requirement | Target |
|---|---|---|
| NFR-01 | Page load | < 2 s with 10,000 rows |
| NFR-02 | Browser support | Edge and Chrome, desktop; tablet optional |
| NFR-03 | Accessibility | WCAG 2.1 AA contrast |
| NFR-04 | Language | English (add Dutch/Thai/... if needed) |

## 6. Naming and coding standards
Refer to `08-agent-skills/skills/app-mendix-standards`. List exceptions here.

## 7. Constraints for the AI agent
- No deployment, no git push, no external messages, no production data
- Allowed local services the agent may call during build and test: ...
