# WinTheme Studio – Liquid Glass Desktop

Production Windows 11 desktop customization suite built with **Rust**, **Tauri 2**, **Windows-rs**, **SQLite**, **React**, **TypeScript**, **Tailwind CSS**, **Framer Motion**, and **Zustand**.

## Documentation

- [Liquid Glass Design System & Dynamic Island](docs/LIQUID_GLASS_DESIGN_SYSTEM.md)
- [System Architecture](docs/ARCHITECTURE.md)
- [Technical Feasibility & Windows 11 APIs](docs/FEASIBILITY_AND_WINDOWS_APIS.md)
- [Theme Package Schema (`theme.json`)](docs/THEME_SCHEMA.md)
- [Development Roadmap](docs/ROADMAP.md)

## Verified Toolchain & Commands

```powershell
# Frontend dependencies & production bundle
pnpm.cmd --dir frontend install
pnpm.cmd --dir frontend typecheck
pnpm.cmd --dir frontend build

# Rust backend tests & build
cargo test --manifest-path src-tauri/Cargo.toml
cargo build --manifest-path src-tauri/Cargo.toml

# Run desktop app in development mode
pnpm.cmd --dir frontend dev
cargo run --manifest-path src-tauri/Cargo.toml
```
