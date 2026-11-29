# Otras Plataformas y Repositorios

> **Source card** · *Platforms & reference repositories*
> - **Type:** Landscape index (Spanish) — comparison table
> - **Covers:** Warp, Factory.ai, Mastra, Copilot, Cursor, Devin, 8090, Agentastic, Attractor, OSS blueprints
> - **Maps to:** Build-vs-adopt input for ADR on harness/platform (D3)
> - **Overlaps:** —
> - **Reliability notes:** Vendor strengths/limits are opinions as of 2026; re-check before client use
> - **Status:** verbatim content as provided; formatting normalized only

| Plataforma / Herramienta | Enfoque Central | Puntos Fuertes | Limitaciones / Riesgos |
|---|---|---|---|
| Warp Factories | Infraestructura de fábrica en la nube como código (agnóstica de modelos y harnesses ). | Definida en Git; evaluadores LLM en línea integrados; bucles de auto-mejora; soberanía de datos e inferencia propia. | Código cerrado; requiere entorno en la nube; sobredimensionado para desarrolladores individuales. |
| Factory (Factory.ai) | Ciclo de vida del software totalmente agentico ( Droids especializados). | Cobertura de extremo a extremo (triaje, código, QA, seguridad, AutoWiki); opciones on-premise y air-gapped . | Integración directa SIEM y certificaciones ZDR no documentadas públicamente. |
| Mastra Factory | Framework de código abierto (TypeScript/Apache 2.0) para fábricas de software. | Servidor de fábrica desacoplado de los repositorios; sandboxes , autenticación y modelos intercambiables. | Mayor sobrecarga de configuración inicial en comparación con plataformas SaaS llave en mano. |
| GitHub Copilot Enterprise | Agente de código autónomo integrado nativamente en la plataforma GitHub. | Integración profunda con flujos de trabajo de GitHub, GitHub Actions y cumplimiento de seguridad empresarial. | Fuerte dependencia de la infraestructura de Microsoft/GitHub; opciones limitadas de residencia de datos. |
| Cursor Background Agents | Agentes en segundo plano integrados con el IDE y terminal. | Alta ergonomía para el desarrollador e integración fluida en la interfaz local. | Carece de acuerdos documentados de ZDR e integración nativa con herramientas SIEM corporativas. |
| Devin (Cognition) | Plataforma administrada de agentes autónomos de desarrollo. | Despliegue inmediato ( turnkey ); capacidad de ejecutar pruebas complejas y auto-mantener sus skills . | Bloqueo de proveedor ( vendor lock-in ) estructurado sobre cuotas y ecosistema de Cognition. |
| 8090 / Agentastic | Especializaciones opuestas (Enterprise regulado vs. Ejecución local). | 8090: Cumplimiento para empresas altamente reguladas. Agentastic: Entorno multi-agente local gratuito sobre Mac/SSH. | 8090: Muy alto costo (\$1M+/año). Agentastic: Limitado a entornos locales DIY. |
| Attractor (StrongDM) | Ejecutor de grafos de lenguaje natural para "Fábricas Oscuras" ( Dark Factories ). | Código abierto (Apache 2.0); no requiere intervención humana; validación contra universos de gemelos digitales. | Alto consumo de tokens (\$1,000/día por desarrollador); riesgo de verificación circular sin supervisión. |
| software-factory-26 | Repositorio modelo de fábrica basada en habilidades e infraestructura. | Separación clara entre método ( skills en Markdown) y maquinaria (GitHub Actions y sandboxes con guardias JS). | Diseñado como plantilla de referencia; requiere adaptación para producción empresarial. |
| Chipagosfinest/software-factory | Blueprint de integración de fábricas agenticas en el ecosistema GitHub 2026. | Uso de GitHub Agent HQ , perfiles en .github/agents/ y flujos agenticos (gh aw). | Alta dependencia de las características específicas lanzadas por GitHub en 2026\. |
