# 3\. Marcos de Trabajo, Artículos Técnicos y Guías Prácticas

> **Source card** · *Frameworks & practical guides*
> - **Type:** Landscape index (Spanish)
> - **Covers:** Osmani (Claude Code shipping), Schaefer/Langfuse (improver loop), beamnxw (four-layer agent stack)
> - **Maps to:** Verification, Learning; four-layer stack = diagnostic lens
> - **Overlaps:** Langfuse loop expanded in `02-deep-dives/observability-and-learning/`
> - **Reliability notes:** Contains synthesis artifacts (`SOURCE_IMAGE_1`, "Grok Bot")
> - **Status:** verbatim content as provided; formatting normalized only

## 3.1. Addy Osmani (Anthropic / Claude Code Team) — "A practical guide to shipping with Claude Code"

* **Componentes Principales de**  ***Claude Ship***  **:**  
  * **Code Review:**  Inspección profunda de Pull Requests mediante múltiples lentes analíticos con verificación adversarial.  
  * **PR Steward:**  Agente encargado de mantener los PRs en estado verde (corrige CI, limpia conflictos y aplica correcciones de revisiones) sin atribución de aprobación o fusión.  
  * **Claude Approvals:**  Motor de aprobación que aplica políticas declarativas definidas por el equipo en el archivo .claude/approvals.yml.  
* **Comandos CLI Principales:**  
  * /code-review: Ejecuta revisiones locales o en la nube (high, ultra, \--fix, \--comment).  
  * /ship: Consolida cambios pendientes, crea la rama, publica el PR, ejecuta la revisión e inicia una sesión de observación ( *watch* ) de hasta 7 días.  
  * /steward: Inicia la supervisión e iteración sobre un PR existente para resolver fallos de CI o conflictos.  
* **Archivos de Configuración Requeridos:**  
  * CLAUDE.md: Instrucciones de contexto generales para desarrollo local.  
  * REVIEW.md: Reglas específicas de revisión de código para el repositorio.  
  * .claude/skills/steward/SKILL.md: Guías y reglas de mantenimiento automatizado para los PRs.  
  * .claude/skills/verify/SKILL.md: Comandos explícitos para el arranque y verificación de la aplicación.  
* **Regla de Escalación:**  Si una verificación falla iterativamente tras 3 intentos, el agente detiene los reintentos autónomos y escala el problema directamente al autor humano.

## 3.2. Annabell Schaefer (Langfuse) — "Build a simple 'agent software factory'"

1. **Bucle del "Agente Mejorador":**  Sistema minimalista que conecta un agente programado (ej. Grok Bot) con las trazas de producción registradas en Langfuse.  
2. **Cinco Elementos Base:**  
   * *Trazas de producción completas:*  Captura de  *prompts* , llamadas a herramientas e I/O de herramientas.  
   * *Mecanismo de selección de trazas:*  Filtrado por anomalías de telemetría (errores, latencia, costo) y señales de retroalimentación de usuarios.  
   * *Especificación de calidad escrita:*  Documento vivo en docs/agent-quality.md.  
   * *Barrido programado (*  *Scheduled sweep*  *):*  Rutina diaria que inspecciona las trazas contra la especificación.  
   * *Agente de verificación y acción:*  Agente con acceso al repositorio capaz de ejecutar experimentos vía SDK y abrir PRs validados.  
3. **Calibración Diaria de Zonas Grises y Graduación a Datasets (**  **SOURCE\_IMAGE\_1**  **):**  Ante situaciones ambiguas, el agente presenta de 2 a 3 ejemplos al desarrollador humano. La respuesta humana actualiza directamente el archivo docs/agent-quality.md. Como representa la arquitectura visual en SOURCE\_IMAGE\_1, la evaluación de estas zonas grises evoluciona progresivamente: las revisiones diarias efectuadas por los ingenieros se gradúan formalmente hacia Datasets estructurados en Langfuse. Estos Datasets sirven para ejecutar experimentos automatizados vía SDK y validar los experimentos antes de abrir cualquier PR en la base de código.

## 3.3. beamnxw ./ (Karpathy, Cherny, Osmani) — "Context vs Prompt vs Loop vs Harness Engineering: The Four-Layer Agent Stack"

* **La Pila de Agentes de Cuatro Capas:**

| Capa | Unidad de Trabajo | Elementos de Diseño | Artefactos Típicos | Escenario Dominante |
|---|---|---|---|---|
| 1\. Prompt Engineering | Un mensaje individual. | Redacción, formato, Chain-of-Thought , ejemplos few-shot . | System prompt , plantillas de usuario. | Tareas de un solo turno, prototipado inicial. |
| 2\. Context Engineering | Paquete completo por llamada al LLM. | Selección de contenido, ordenamiento, presupuesto de tokens , caché. | CLAUDE.md, fragmentos RAG, herramientas activas, recorte de historial. | Agentes multiturno, consultas a bases de código, control de costos. |
| 3\. Loop Engineering | Ejecución completa del trabajo. | Disparadores ( triggers ), definición de objetivos, acciones, verificación, memoria. | Especificaciones /goal, tareas programadas ( cron ), espejos de triaje. | Desarrollo autónomo de software, agentes desatendidos. |
| 4\. Harness Engineering | Entorno de ejecución y runtime . | Aislamiento en sandbox , reintentos, puntos de control ( checkpoints ), logs. | Claude Code, LangGraph, orquestadores propietarios. | Confiabilidad en producción, ejecución segura de herramientas. |

* **Matriz Diagnóstica de Fallos de Rendimiento:**  
  * *El agente malinterpreta las instrucciones:*  Fallo en  **Prompt Engineering**  → Reescribir el  *prompt*  del sistema y agregar ejemplos  *few-shot* .  
  * *El agente carece de contexto o archivos:*  Fallo en  **Context Engineering**  → Ajustar RAG, mapa de documentación o archivo CLAUDE.md.  
  * *El agente se detiene antes de terminar o entra en bucle infinito:*  Fallo en  **Loop Engineering**  → Definir un objetivo verificable y ajustar el paso de autoverificación.  
  * *Las llamadas a herramientas fallan, se duplican escrituras o se cuelgan procesos:*  Fallo en  **Harness Engineering**  → Implementar  *timeouts* ,  *checkpoints*  estables e idempotencia en las herramientas.
