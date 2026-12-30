# Shared contracts and domain rules

Public request/response schemas (`contracts/`), pure domain rules (`domain/`), and the feature flag list (`flags.ts`), used by both frontend and backend.

Keep Vue, router, server framework, database, and environment dependencies out of these modules. Shared validation supports browser feedback; the server remains authoritative.
