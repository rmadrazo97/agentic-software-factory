# 1\. Presentaciones Principales y Ponencias en Video (YouTube & Conferencias)

> **Source card** · *Talks & presentations*
> - **Type:** Landscape index (Spanish)
> - **Covers:** Conference talks: Horthy, Yan (Cognition), Lloyd (Warp), Ronacher, plus Stripe, Ramp, Delinea, IBM/AWS, Arize and others
> - **Maps to:** All planes; strongest on Control, Execution, Learning
> - **Overlaps:** Lloyd/Ronacher content also summarized in `02-deep-dives/`
> - **Reliability notes:** Secondary summaries of videos; metrics unverified (e.g. SlopCodeBench scores, 40x/2.7x)
> - **Status:** verbatim content as provided; formatting normalized only

## 1.1. Dex Horthy (Factory / Human Layer) — "12 Rules for a Software Factory That Doesn't Ship Slop" (AI Engineer)

* **Autor / Organismo:**  Dex Horthy (ex-CEO y cofundador de Human Layer, actualmente integrado en Factory).  
* **Canal / Evento:**  AI Engineer.  
* **Conceptos Clave:**  
  * **Pila de 12 Reglas para Fábricas de Software:**  Sistematización de la automatización agentica a través de principios probados de ingeniería de software, gobernanza estricta y control de calidad continuo.  
  * **Benchmark SlopCodeBench:**  Desarrollado en colaboración con el laboratorio de Gabe Waransky en la Universidad de Wisconsin. Evalúa la capacidad de los modelos de lenguaje para hacer evolucionar bases de código a lo largo del tiempo mediante puntos de control ( *checkpoints* ), midiendo más de 200 reglas de calidad de código y métricas como la complejidad ciclomática. Muestra una saturación actual muy baja (GPT-5.5 alcanza un 15% de efectividad y Astra un 16.3%).  
  * **Métricas de Degradación de Código (**  ***Slop***  **):**  Evidencia empírica de degradación acumulativa por parte de los modelos (ej. modelos modernos escribiendo Python 3 con sintaxis obsoleta de Python 2, incrementando el uso de cadenas formato %s en lugar de  *f-strings*  y forzando el uso de excepciones en lugar de tuplas).  
  * **Presión Frontal (**  ***Forward Pressure***  **) vs. Presión Trasera (**  ***Back Pressure***  **):**  La presión frontal gestiona los disparadores automatizados para iniciar el trabajo (enrutando solicitudes de funciones e incidentes Sentry directamente a la fábrica). La presión trasera establece las barreras de contención que permiten a los agentes escalar autónomamente ( *hill-climbing* ) mediante revisión de código agentica, pruebas automatizadas,  *linters*  formales y verificaciones en CI/CD sin congelar el flujo humano.  
  * **Alineación Visual y Habilidad "Show Me":**  Implementación de la habilidad ejecutable show me (\>40,000 instalaciones), que genera maquetas HTML, tablas y gráficos ejecutados en vivo para acelerar la comprensión del desarrollador mediante representaciones visuales en lugar de extensos bloques de texto.  
  * **Manifiesto Anti-Slop (**  ***slopmanifesto.com***  **):**  Redactado en colaboración con Swix, Philip y líderes de la industria (OpenAI, xAI, ZoomInfo). Expone la asimetría fundamental del  *slop* : mientras el costo de generar un PR de 1,000 líneas tiende a cero, el costo cognitivo humano de revisarlo permanece constante. Valora los resultados sobre el volumen, la comprensión sobre la velocidad y el pensamiento crítico sobre el borrador inicial del modelo.  
* **Contribución Arquitectónica:**  Define que una fábrica de software agentica robusta no exige reinventar la ingeniería de software, sino aplicar barreras preexistentes (planificación previa mediante evaluación de "dolor esperado", banderas de características como LaunchDarkly/PostHog y centralización de la forja de diseño) integradas con agentes de verificación en segundo plano.

## 1.2. Walden Yan (Cognition) — "40x More Merged PRs With 2.7x the Engineers" (AI Engineer)

* **Autor / Organismo:**  Walden Yan (CPO y cofundador de Cognition / Creadores de Devin).  
* **Canal / Evento:**  AI Engineer.  
* **Conceptos Clave:**  
  * **Métrica de Rendimiento Múltiple:**  Demostración de un incremento de 40 veces en el volumen de Pull Requests (PRs) fusionados en un periodo de 12 meses, registrando únicamente un crecimiento de 2.7 veces en el equipo de ingeniería (\>10x de ganancia en productividad por ingeniero manteniendo la calidad arquitectónica).  
  * **Reestructuración en Células (**  ***Pods***  **) Verticales:**  Desmantelamiento de la asignación individual de tickets. Formación de células autónomas reducidas (2-3 ingenieros) respaldadas por enjambres de agentes. Cada célula asume responsabilidad vertical completa: soporte a clientes, QA, gestión de producto ( *PMing* ) y administración de tableros Linear.  
  * **Interacción Exclusiva desde Slack y Evidencia en Video:**  Interfaz operativa totalmente desatendida. Los tickets e incidentes se reenvían desde Slack a Devin. El agente ejecuta la solución en la nube y responde con un video de prueba grabado en vivo de la aplicación funcionando, eliminando la necesidad de abrir el IDE o inspeccionar el entorno local.  
  * **Entornos Locales Aislados en MicroVMs / Docker Compose:**  Sustitución de entornos de prueba en la nube por contenedores localizados en máquinas virtuales aisladas. Los entornos ejecutan simuladores ( *mocks* ) de todos los servicios de terceros y se reconstruyen automáticamente cada hora desde la rama principal. Devin corrige de forma autónoma las instantáneas de las VMs si una compilación falla por cambios recientes en el código.  
  * **Evolución hacia Trabajos Orientados a Metas (**  ***Goal-Driven Agents***  **):**  Transición desde misiones fijas a metas continuas de optimización (ej. reducción sistemática de latencia P99 o paridad completa entre aplicaciones iOS y Android desarrollada autónomamente durante 44 días fusionando 40-50 PRs diarios).  
* **Contribución Arquitectónica:**  Proporciona un plano de infraestructura donde la verificación mediante evidencia en video y la ejecución en contenedores efímeros aislados reemplazan por completo la dependencia del entorno local ( *laptop* ) del desarrollador.

## 1.3. Zach Lloyd (Warp) — "How to Build a Software Factory That Improves Itself" / "AI Software Factory Deep Dive"

* **Autor / Organismo:**  Zach Lloyd (Fundador y CEO de Warp, ex-Principal Engineer en Google).  
* **Canal / Evento:**  AI Engineer / Warp.  
* **Conceptos Clave:**  
  * **Transición desde la Prompt Interactiva Local a la Fábrica en la Nube:**  Exposición de las limitaciones de los agentes locales ejecutados en la máquina del desarrollador (riesgos de seguridad por herencia de credenciales de usuario y vacíos de gobernanza al carecer de auditoría centralizada).  
  * **Tres Pilares Infraestructurales:**  La fábrica debe ser  **Abierta**  (soporte agnóstico para múltiples modelos de frontera y  *harnesses* ),  **Adaptable**  (integrable en sistemas CI/CD preexistentes) y  **Definida en Código**  ( *Factory-as-Code* : flujos,  *skills* , servidores MCP y entornos versionados estrictamente en Git).  
  * **Soberanía de IA (**  ***AI Sovereignty***  **):**  Requisito de mantener la propiedad total de los datos de entrada/salida, ejecución sobre cómputo e inferencia propia y cumplimiento de políticas de Retención Cero de Datos (ZDR).  
  * **Evaluadores en Línea (**  ***Scorers***  **) y Bucle de Auto-Mejora:**  Agentes evaluadores ( *LLM-as-a-judge* ) analizan las ejecuciones completadas para detectar patrones de falla (ej. generación de pruebas redundantes). Agentes observadores ( *Observers* ) agregan estos fallos y proponen Pull Requests automatizados para corregir las configuraciones de la propia fábrica.  
  * **Evaluación Comparativa Privada (**  ***Private Benchmarks***  **):**  Creación de suites de prueba internas basadas en tareas reales pasadas para evaluar modelos y mapear la frontera de costo vs. precisión ( *cost-vs-correctness* ), optimizando el enrutamiento dinámico de modelos.  
  * **Especialización del Rol de Ingeniería:**  Separación del equipo en  *Product Engineers*  (crean características a través de la fábrica) y  *Factory Engineers*  (ingenieros de plataforma dedicados a optimizar los arneses, contextos y herramientas de la fábrica).  
* **Contribución Arquitectónica:**  Establece el patrón de diseño para fábricas auto-optimizadas mediante bucles cerrados de evaluación en la nube y repositorios de control versionados en Git.

## 1.4. Armin Ronacher (Earendil) — "Build the Workshop Before the Software Factory" (AI Engineer)

* **Autor / Organismo:**  Armin Ronacher (Creador de Flask, cofundador de Earendil / Agente Pi).  
* **Canal / Evento:**  AI Engineer.  
* **Conceptos Clave:**  
  * **Distinción entre Taller (**  ***Atelier***  **) y Fábrica de Software:**  Priorización de la construcción de un taller de herramientas de alta precisión para ingenieros antes de escalar a la automatización masiva no supervisada.  
  * **La Atención Humana como Cuello de Botella Primario:**  Muestra cómo el tiempo de ejecución autónoma de los agentes en percentil 90 (P90) se ha incrementado de 2.5 minutos a más de 14 minutos por tarea, mientras la cantidad de  *prompts*  diarios por humano se mantiene constante (\~120-190).  
  * **Estabilidad del**  ***Harness***  **frente a la Evolución del Modelo:**  Demuestra que el  *harness*  central del agente Pi no ha requerido cambios estructurales en un año; las ganancias drásticas de rendimiento derivan directamente del progreso de los modelos subyacentes.  
  * **Prevención del Crecimiento Descontrolado (**  ***Wildwuchs***  **):**  Advertencia contra la proliferación desordenada de bases de código desatendidas, pérdida de estándares interoperables y fragmentación de forks en el ecosistema de código abierto.  
  * **Orquestación en**  ***Code Mode***  **y Clasificadores Rápidos:**  Patrón donde el agente genera y ejecuta código JavaScript/Bash ejecutable para orquestar llamadas a herramientas dinámicamente sin saturar la ventana de contexto. Integración de modelos clasificadores ultra-rápidos (como Jeff) para decisiones lógicas económicas y sin latencia.  
  * **Agentes Durables:**  Capacidad del  *harness*  de suspender y reanudar sesiones y entornos de ejecución ( *sandboxes* ) para aprovechar el agendamiento flexible de inferencia ( *flex scheduling* ).  
* **Contribución Arquitectónica:**  Aporta la visión de agentes durables y orquestación liviana basada en código ejecutable ( *Code Mode* ), priorizando la moderación del contexto y la mantenibilidad del código a largo plazo sobre la generación desatendida.

## 1.5. Ponencias Adicionales de la Industria

* **Patrick Collison (Stripe):**  Exposición sobre el despliegue operativo masivo de  *Claude Code*  en la infraestructura global de desarrolladores de Stripe.  
* **Geoff Charles / Ingenieros de Ramp:**  Análisis detallado de la arquitectura mixta de Ramp, combinando agentes interactivos en el IDE con agentes de fondo ( *background agents* ) para el ciclo de entrega de código y corrección automática de vulnerabilidades.  
* **Marcin Zubrzycki (Delinea) — GOSIM Paris 2026:**  Informe técnico sobre la implementación del orquestador de grafos ejecutable  *Attractor*  (creado por StrongDM) para el desarrollo desatendido de controladores de bases de datos y algoritmos numéricos.  
* **Tejas Kumar (IBM) y Mike Chambers (AWS) — AI Engineer 2026:**  Profundización en  *Harness Engineering* . Análisis de jaulas de producción ( *production cages* ), límites de seguridad operativa en VPCs, gobernanza de llamadas a herramientas y gestión del contexto en la nube.  
* **Arize Observe / Keynote Cortex EVOLVE 2026:**  Definición del Modelo de Madurez de 5 Niveles para la Fábrica de Software Enterprise. Análisis del cambio de cuello de botella: del código generado al flujo de entrega y verificación del SDLC.  
* **Austin Marchese, Joe Maddalone, ZazenCodes, Owain Lewis, Tessl y DevSecOps.fm:**  
  * Austin Marchese / ZazenCodes / Owain Lewis: Guías de construcción práctica de  *harnesses*  deterministas e integración de Claude Code y Codex.  
  * Joe Maddalone / DevSecOps.fm: Crítica técnica sobre los riesgos de las fábricas desatendidas, la degradación en el aprendizaje de ingenieros júnior y la necesidad de controlar las entradas ( *inputs* ) en lugar de auditar solo las salidas ( *outputs* ).  
  * Tessl (AI DevCon NYC): Debates sobre la preservación del diseño arquitectónico en "Fábricas Oscuras" ( *Dark Factories* ).
