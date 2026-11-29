# 2\. Estudios de Caso Enterprise y Publicaciones de Ingeniería

> **Source card** · *Enterprise case studies*
> - **Type:** Landscape index (Spanish)
> - **Covers:** Stripe, Ramp, Spotify, Uber, OpenAI, Anthropic engineering publications
> - **Maps to:** Execution, Verification, Economics
> - **Overlaps:** Same companies cited throughout `02-deep-dives/`
> - **Reliability notes:** Headline metrics need primary-source checks (9,000 PRs/week, >70% PRs at Uber, 1M LOC at OpenAI)
> - **Status:** verbatim content as provided; formatting normalized only

## 2.1. Stripe (Sistemas Minions y Orbit)

* **Organización:**  Stripe.  
* **Sistemas Desarrollados:**   *Minions*  (agentes de ejecución de un solo disparo) y su evolución a  *Orbit*  (escalado de flujos de trabajo), complementados por el agente revisor adversarial  *Gru* .  
* **Infraestructura Subyacente:**  
  * Entornos de desarrollo efímeros ( *devboxes* ) alojados en AWS EC2, precalentados y arrancados en menos de 10 segundos con cachés de Bazel y verificación de tipos listos.  
  * *Harness*  basado en una bifurcación de Goose conectada a un servidor MCP interno que expone más de 400 herramientas corporativas.  
  * Archivos TEST.md en el repositorio para guiar la ejecución determinista de pruebas por parte del agente.  
* **Métricas e Impacto Operativo:**  
  * Escalado de 1,000 a 9,000 Pull Requests semanales creados y consolidados por agentes sobre un monorepositorio en Ruby de más de 100 millones de líneas de código.  
  * Reducción drástica del costo unitario por desarrollo frente a la interacción local.

## 2.2. Ramp (Sistema Inspect)

* **Organización:**  Ramp.  
* **Sistema Desarrollado:**   *Inspect*  (plataforma de agentes de fondo para desarrollo y seguridad).  
* **Infraestructura Subyacente:**  
  * Entornos aislados  *Modal Sandboxes*  utilizando microVMs gVisor. Las imágenes de contenedor por repositorio se reconstruyen automáticamente cada 30 minutos.  
  * Integración directa con Cloudflare para la resolución de rutas de prueba.  
  * Bucle cerrado de autoverificación: ejecución de pruebas, consultas en tiempo real a Sentry y Datadog, alternancia de  *feature flags*  y captura de capturas de pantalla de UI.  
* **Métricas e Impacto Operativo:**  
  * Del 30% a más del 50% de los PRs de frontend y backend fusionados son creados automáticamente por agentes.  
  * Remediación masiva autónoma de más de 100 vulnerabilidades de seguridad en una sola pasada, incluyendo fallos críticos de Direct Object Reference (IDOR).

## 2.3. Spotify (Sistema Honk)

* **Organización:**  Spotify.  
* **Sistema Desarrollado:**   *Honk* .  
* **Infraestructura Subyacente:**  
  * Desacoplamiento arquitectónico total entre el entorno de ejecución del agente y el servicio de verificación CI.  
  * Flota distribuida sobre la infraestructura global de  *Fleet Management*  de Spotify.  
  * El contenedor del agente ejecuta únicamente tareas de edición local, envía la rama a GitHub y delega la validación pesada (ej. compilaciones de iOS) al sistema CI externo.  
* **Métricas e Impacto Operativo:**  
  * Producción de 1,000 PRs fusionados cada 10 días (previamente requería 3 meses).  
  * Aceleración del 60% al 90% en los cronogramas de migración masiva de código Java en miles de repositorios.

## 2.4. Uber Engineering

* **Organización:**  Uber.  
* **Sistemas e Infraestructura:**  
  * Infraestructura a gran escala fundamentada en grafos de conocimiento ( *graph grounding* ) para reducir la carga útil de contexto por turno.  
  * Desarrollo e integración de una biblioteca de más de 3,600 habilidades reusables para el ciclo de vida del software (SDLC), registrando más de 30,000 ejecuciones diarias.  
* **Métricas e Impacto Operativo:**  
  * Más del 70% de los Pull Requests totales en la empresa son atribuidos a la actividad de agentes.  
  * Control del gasto de inferencia mediante una ecuación formal de costo de 6 términos para mantener la optimización económica en la frontera de Pareto.

## 2.5. OpenAI & Anthropic

* **OpenAI (Harness Engineering para Codex):**  
  * **Sistemas e Infraestructura:**  Reemplazo de los archivos monolíticos AGENTS.md por una estructura de mapa sintáctico de \~100 líneas que apunta a una carpeta docs/ indexada dinámicamente. Implementación de agentes recurrentes de mantenimiento de documentación ( *doc-gardening* ) y reproducción de errores mediante ejecuciones en video.  
  * **Métricas:**  \~1 millón de líneas de código enviadas a producción por un equipo de 3 ingenieros en un décimo del tiempo estimado manual.  
* **Anthropic (Harness para Agentes de Larga Duración):**  
  * **Sistemas e Infraestructura:**  Patrón de arquitectura de dos agentes:  *Initializer Agent*  (analiza el entorno y crea el plan) y  *Worker Agent*  (ejecuta el trabajo recursivamente). Externalización de estado mediante init.sh, listas de características estructuradas en tests.json (evita la sobreescritura accidental presente en Markdown) y registros de traspaso en claude-progress.txt.  
  * **Métricas:**  Eliminación de declaraciones prematuras de victoria y capacidad de ejecución durante días superando múltiples reinicios de contexto.
