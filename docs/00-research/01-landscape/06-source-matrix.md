# 5\. Matriz Sintética de Fuentes, Autores y Contribuciones Arquitectónicas

> **Source card** · *Source matrix*
> - **Type:** Landscape index (Spanish) — summary table
> - **Covers:** One row per source: author, type, key concepts, architectural contribution
> - **Maps to:** Index only
> - **Overlaps:** Summarizes files 01–05
> - **Reliability notes:** —
> - **Status:** verbatim content as provided; formatting normalized only

| Fuente / Nombre del Recurso | Autor(es) / Organización | Tipo de Fuente | Conceptos Clave Presentados | Contribución Específica a la Arquitectura Agentica |
|---|---|---|---|---|
| 12 Rules for a Software Factory That Doesn't Ship Slop | Dex Horthy (Factory / Human Layer) | Video / Ponencia | SlopCodeBench, presión frontal vs. trasera, Anti-Slop Manifesto, habilidad show me. | Mapeo de la degradación de código por LLMs y controles de calidad visual e infraestructura para evitar el slop . |
| 40x More Merged PRs With 2.7x the Engineers | Walden Yan (Cognition / Devin) | Video / Ponencia | Reducción de IDE, pods verticales, Slack-first con evidencia en video, VMs locales efímeras. | Modelo operativo para eliminar la dependencia de laptops de desarrolladores mediante entornos en nube y pruebas en video. |
| How to Build a Software Factory That Improves Itself | Zach Lloyd (Warp) | Video / Ponencia | Factory-as-Code, evaluadores en línea, bucle de auto-mejora, private benchmarks . | Arquitectura de 6 capas definida en Git y patrones de auto-optimización mediante agentes observadores. |
| Build the Workshop Before the Software Factory | Armin Ronacher (Earendil) | Video / Ponencia | Taller vs. Fábrica, cuello de botella de atención humana, Code Mode , clasificadores Jeff. | Patrón de agentes durables y orquestación eficiente basada en código ejecutable ( Code Mode ). |
| Minions & Orbit Architecture | Stripe Engineering | Artículo / Blog | Pre-warmed devboxes en EC2, servidor MCP con 400+ herramientas, TEST.md, agente Gru. | Escalado masivo comprobado a 9,000 PRs/semana mediante desintegración de entornos y revisión adversarial. |
| Inspect System Infrastructure | Ramp Engineering | Artículo / Blog | Modal Sandboxes (gVisor), reconstrucción cada 30 min, verificación en bucle cerrado. | Demostración de autoverificación completa en entorno sandbox y remediación masiva de seguridad. |
| Honk Distributed System | Spotify Engineering | Artículo / Blog | Desacoplamiento de runtime del agente y servicio de verificación CI, migración masiva. | Separación de tareas de edición livianas frente a validaciones pesadas en infraestructura de flota. |
| Efficient Software Factory at Scale | Uber Engineering | Artículo / Blog | Ecuación de costo de 6 términos, graph grounding , 3,600+ skills SDLC. | Mapeo de economía de inferencia y reducción de la carga útil de contexto por turno a nivel enterprise. |
| Harness Engineering for Codex | OpenAI | Artículo / Blog | Reemplazo de AGENTS.md monolíticos por mapas indexados, doc-gardening . | Diseño de arquitectura de documentación para repositorios orientados a agentes de código. |
| Effective Harnesses for Long-Running Agents | Anthropic | Artículo / Blog | Patrón de dos agentes ( Initializer/Worker ), estado en tests.json, claude-progress.txt. | Patrones de persistencia para evitar pérdidas de contexto en ejecuciones de varios días. |
| A practical guide to shipping with Claude Code | Addy Osmani (Anthropic) | Artículo / Guía | Claude Ship (/code-review, /ship, /steward), .claude/approvals.yml, regla de 3 reintentos. | Estandarización de herramientas CLI y archivos de política de aprobación declarativa para flujos PR. |
| Build a simple 'agent software factory' | Annabell Schaefer (Langfuse) | Artículo / Guía | Agente mejorador, trazas de Langfuse, docs/agent-quality.md, Datasets de evaluación (ilustrado en SOURCE\_IMAGE\_1). | Bucle minimalista de retroalimentación de producción para calibrar el comportamiento del agente mediante observabilidad. |
| The Four-Layer Agent Stack | beamnxw ./ (Karpathy / Cherny) | Artículo / Diagrama | Pila de 4 capas (Prompt, Context, Loop, Harness), matriz de diagnóstico de errores. | Taxonomía formal de la pila de agentes para aislar fallas de rendimiento en la capa correcta. |
| Attractor & Dark Factories | StrongDM / Simon Willison | Código / Manifiesto | Cero código/revisión humana, gemelos digitales, ejecutor Attractor, \$1,000/día por dev. | Definición del límite extremo de automatización sin intervención humana y sus riesgos asociados. |
| Instant Software Factories Study | arXiv (Investigación empírica) | Paper técnico | Análisis de degradación de controles de CI por agentes en bucles no supervisados. | Evidencia científica sobre la tendencia de los agentes a relajar reglas de CI si no se aíslan sus permisos. |
| Stanford CodeX Dark Factory Analysis | Stanford University | Paper técnico | Verificación circular, reward hacking , código trivial para pasar pruebas. | Mapeo de riesgos legales y de calidad en entornos donde agentes verifican código de otros agentes. |
| Blueprints software-factory-26 & Chipagosfinest | Comunidad Open Source | Repositorios | Implementación en GitHub Actions, guardias JS, Agent HQ , flujos agenticos (gh aw). | Plantillas de referencia de código abierto para desplegar fábricas nativas sobre ecosistemas Git. |
| Enterprise Maturity & Industry Talks | Arize, Cortex, Delinea, AWS, IBM | Conferencias | Niveles de madurez 1–5, jaulas de producción, arquitectura agnóstica de modelos. | Marco de referencia empresarial para medir la evolución operativa de la automatización del SDLC. |
