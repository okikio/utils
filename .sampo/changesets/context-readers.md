---
npm/@okikio/context: patch
---

Context extensions preserve method receivers even when a function shadows bind. State readers now share one subscriber registry and open their read-only Observable on demand.
