# AgriSense final-project visual documentation

This chapter is the visual companion to the source-level completion audit. It is the report-ready visual chapter for the system architecture, database design, data engineering, machine learning, chatbot/RAG, disease detection, calendar/notification, UML, and DFD sections. All diagrams are editable Mermaid source embedded in Markdown, so they can be reviewed, changed, and rendered by Mermaid-compatible tooling without recreating artwork.

## Visual chapters

- [Architecture diagrams](./diagrams/architecture/system-architecture.md)
- [Database diagrams](./diagrams/database/database-architecture.md)
- [Data engineering diagrams](./diagrams/data-engineering/data-engineering.md)
- [Machine-learning diagrams](./diagrams/machine-learning/machine-learning.md)
- [Chatbot and RAG diagrams](./diagrams/chatbot-rag/chatbot-rag.md)
- [Disease-detection diagrams](./diagrams/disease-detection/disease-detection.md)
- [Calendar and notification diagrams](./diagrams/calendar-notifications/calendar-notifications.md)
- [UML diagrams](./diagrams/uml/uml.md)
- [Data-flow diagrams](./diagrams/data-flow/data-flow.md)
- [Complete figure index](./DIAGRAM_INDEX.md)

## Report and presentation integration

The source-level report integration point is the [master completion audit](../MASTER_COMPLETION_AUDIT.md). Its visual documentation section maps each academic chapter to the corresponding figure range. A presentation can use the same numbered figures without redrawing them; each Markdown code block is an editable Mermaid source diagram.

The collection intentionally distinguishes:

- **Implemented:** represented with solid data-flow edges and concrete source names.
- **Configuration-dependent:** represented with dashed edges where credentials, provider registration, or external availability is required.
- **Experiment/status only:** represented as status evidence and never as an operational deployed component.

No PowerPoint, Word, or PDF report source exists in this repository. SVG/PNG rendering is not committed because Mermaid CLI is not installed in the current environment. To render locally after installing a Mermaid-compatible renderer, export each Mermaid block to SVG and place outputs beside its source Markdown file; the index remains the authoritative figure numbering.
