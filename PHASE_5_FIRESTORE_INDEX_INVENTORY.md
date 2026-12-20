# HACKMIND AI PRO — Phase 5 Firestore Composite Index Inventory

**Source File:** `firestore.indexes.json`  
**Target Project:** `hackmind-ai-pro` (Database: `(default)`)  
**Total Composite Indexes:** `18`  
**Field Overrides:** `0` (`"fieldOverrides": []`)  

---

## Complete Composite Index Table (18 Definitions)

| # | Collection Group | Query Scope | Field 1 | Field 1 Order | Field 1 Array Config | Field 2 | Field 2 Order | Field 2 Array Config |
| :-: | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| 1 | `hackathons` | `COLLECTION` | `status` | `ASCENDING` | — | `createdAt` | `DESCENDING` | — |
| 2 | `hackathons` | `COLLECTION` | `organizerId` | `ASCENDING` | — | `createdAt` | `DESCENDING` | — |
| 3 | `registrations` | `COLLECTION` | `hackathonId` | `ASCENDING` | — | `status` | `ASCENDING` | — |
| 4 | `registrations` | `COLLECTION` | `organizerId` | `ASCENDING` | — | `createdAt` | `DESCENDING` | — |
| 5 | `registrations` | `COLLECTION` | `userId` | `ASCENDING` | — | `hackathonId` | `ASCENDING` | — |
| 6 | `teams` | `COLLECTION` | `organizerId` | `ASCENDING` | — | `hackathonId` | `ASCENDING` | — |
| 7 | `teams` | `COLLECTION` | `memberIds` | — | `CONTAINS` | `createdAt` | `DESCENDING` | — |
| 8 | `submissions` | `COLLECTION` | `organizerId` | `ASCENDING` | — | `hackathonId` | `ASCENDING` | — |
| 9 | `submissions` | `COLLECTION` | `memberIds` | — | `CONTAINS` | `updatedAt` | `DESCENDING` | — |
| 10 | `judgeAssignments` | `COLLECTION` | `judgeId` | `ASCENDING` | — | `status` | `ASCENDING` | — |
| 11 | `judgeAssignments` | `COLLECTION` | `organizerId` | `ASCENDING` | — | `hackathonId` | `ASCENDING` | — |
| 12 | `evaluations` | `COLLECTION` | `judgeId` | `ASCENDING` | — | `hackathonId` | `ASCENDING` | — |
| 13 | `evaluations` | `COLLECTION` | `organizerId` | `ASCENDING` | — | `hackathonId` | `ASCENDING` | — |
| 14 | `auditLogs` | `COLLECTION` | `actorId` | `ASCENDING` | — | `createdAt` | `DESCENDING` | — |
| 15 | `auditLogs` | `COLLECTION` | `hackathonId` | `ASCENDING` | — | `createdAt` | `DESCENDING` | — |
| 16 | `notifications` | `COLLECTION` | `userId` | `ASCENDING` | — | `createdAt` | `DESCENDING` | — |
| 17 | `sponsors` | `COLLECTION` | `sponsorUserId` | `ASCENDING` | — | `createdAt` | `DESCENDING` | — |
| 18 | `sponsors` | `COLLECTION` | `organizerId` | `ASCENDING` | — | `createdAt` | `DESCENDING` | — |

---

## Summary by Collection Group

| Collection Group | Index Count |
| :--- | :-: |
| `hackathons` | 2 |
| `registrations` | 3 |
| `teams` | 2 |
| `submissions` | 2 |
| `judgeAssignments` | 2 |
| `evaluations` | 2 |
| `auditLogs` | 2 |
| `notifications` | 1 |
| `sponsors` | 2 |
| **Total** | **18** |

---

## Field Overrides

- **Count:** `0` (`"fieldOverrides": []`)

---

## Non-Modification Confirmation

- No existing source or configuration files were modified.
- No deployments or Firebase setting changes were executed.
