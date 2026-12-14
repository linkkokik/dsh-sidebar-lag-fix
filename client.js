window.__ModuleLoader__.load({
  id: 'dsh-sidebar-lag-fix',
  factory() {
    const styleId = 'dsh-sidebar-lag-fix'
    const marker = 'data-dsh-rightbar-snap'
    const holdAttr = 'data-dsh-rightbar-hold'
    const fadeAttr = 'data-dsh-rightbar-fade'
    const fadeRootAttr = 'data-dsh-rightbar-fade-root'
    const oldGridVar = '--dsh-sidebar-old-grid'
    // No extra hold after the fade-out: the width is given back as soon as
    // the center is actually transparent, so the blank period stays short.
    const HOLD_MS = 0
    const FADE_OUT_MS = 60
    const FADE_IN_MS = 120
    const BLUR_PX = 4
    // If the fade-out transition never reaches full transparency (for example
    // a future DSH overrides the styles), give the width back instead of
    // holding the old grid forever.
    const FADE_OUT_MAX_MS = 800
    // DSH folds the extra view tabs in a ResizeObserver -> startTransition
    // after the width changes. Give that work a bounded amount of time to
    // finish before showing the center again.
    const LAYOUT_SETTLE_MAX_MS = 300
    // Give the ResizeObserver -> startTransition commit a moment to land even
    // when the tab count does not change visibly before fading back in.
    const LAYOUT_SETTLE_MIN_MS = 50

    const css = [
      '/* Only a right-sidebar toggle gets the snap marker. The left sidebar keeps',
      '   DSH\'s native eased grid transition. */',
      `[${marker}][data-animating] {`,
      '  transition-duration: 1ms !important;',
      '  transition-timing-function: linear !important;',
      '}',
      '/* Fade-through for the conversation when the right sidebar toggles.',
      '   Hold the old grid width briefly while the text fades out, then let the',
      '   one reflow happen while it is invisible and fade the new layout back in.',
      '   The sidebar panel slides independently on the compositor. */',
      `[${holdAttr}] {`,
      `  grid-template-columns: var(${oldGridVar}) !important;`,
      '}',
      `[${fadeAttr}] [${fadeRootAttr}] {`,
      '  will-change: opacity, filter;',
      '}',
      `[${fadeAttr}="out"] [${fadeRootAttr}] {`,
      '  opacity: 0;',
      `  filter: blur(${BLUR_PX}px);`,
      `  transition: opacity ${FADE_OUT_MS}ms ease-out, filter ${FADE_OUT_MS}ms ease-out;`,
      '}',
      `[${fadeAttr}="in"] [${fadeRootAttr}] {`,
      '  opacity: 1;',
      '  filter: blur(0);',
      `  transition: opacity ${FADE_IN_MS}ms ease-in, filter ${FADE_IN_MS}ms ease-in;`,
      '}',
      '@media (prefers-reduced-motion: reduce) {',
      `  [${fadeAttr}] [${fadeRootAttr}] {`,
      '    opacity: 1;',
      '    filter: none;',
      '    transition: none;',
      '    will-change: auto;',
      '  }',
      '}',
      '',
    ].join('\n')

    return {
      apply(ctx) {
        ctx.effect(() => {
          const previous = document.getElementById(styleId)
          if (previous) previous.remove()
          for (const attr of [marker, holdAttr, fadeAttr, fadeRootAttr]) {
            for (const stale of document.querySelectorAll(`[${attr}]`)) stale.removeAttribute(attr)
          }

          const style = document.createElement('style')
          style.id = styleId
          style.dataset.dshSidebarLagFix = '1'
          style.textContent = css
          document.head.appendChild(style)

          // Last inline grid value of each frame, so a right-sidebar toggle can
          // hold the old width while the conversation fades out.
          const lastGrid = new WeakMap()
          for (const frame of document.querySelectorAll('div[style*="grid-template-columns"]')) {
            lastGrid.set(frame, frame.style.gridTemplateColumns)
          }
          const gridFromStyleText = (text) => {
            if (typeof text !== 'string') return ''
            const match = text.match(/(?:^|;)\s*grid-template-columns\s*:\s*([^;]+)/i)
            return match ? match[1].trim() : ''
          }
          const normalizeGrid = (text) => typeof text === 'string' ? text.replace(/\s+/g, ' ').trim() : ''
          // The whole center column reflows with the grid, not just the chat
          // text: header, view tabs, progress strip and composer shift too.
          // The center column is the frame's direct child that contains the
          // chat flow; fade all of it so nothing visibly moves except the slide.
          const fadeRootFor = (frame) => {
            const flow = frame.querySelector('[data-chat-flow]')
            if (!flow) return null
            let node = flow
            while (node.parentElement && node.parentElement !== frame) node = node.parentElement
            return node.parentElement === frame ? node : null
          }
          // DSH folds the view tabs from the available row width (see
          // ConversationSessionHeader in dsh-client-ui-conversation). While
          // the count is still above that limit, a startTransition update is
          // pending and the center must stay invisible.
          const tabsFit = (root) => {
            const list = root.querySelector('[data-conversation-tabs]')
            const row = list?.parentElement
            if (!list || !row) return true
            const limit = Math.max(1, Math.floor((Math.round(row.getBoundingClientRect().width) - 48) / 120))
            return list.children.length <= limit
          }

          let held = null
          const cancelHold = () => {
            if (held === null) return
            const state = held
            clearTimeout(state.timer)
            clearTimeout(state.fadeTimer)
            if (state.raf) cancelAnimationFrame(state.raf)
            state.frame.removeAttribute(holdAttr)
            state.frame.removeAttribute(fadeAttr)
            state.fadeRoot.removeAttribute(fadeRootAttr)
            state.frame.style.removeProperty(oldGridVar)
            held = null
          }

          const startHold = (frame, oldGrid) => {
            if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
            if (!oldGrid) return
            const fadeRoot = fadeRootFor(frame)
            if (!fadeRoot) return

            const heldGrid = normalizeGrid(oldGrid)
            frame.style.setProperty(oldGridVar, heldGrid)
            fadeRoot.setAttribute(fadeRootAttr, '')
            frame.setAttribute(holdAttr, '')
            frame.setAttribute(fadeAttr, 'out')

            const state = { frame, fadeRoot, timer: 0, fadeTimer: 0, raf: 0, grid: heldGrid, startedAt: performance.now() }
            held = state
            const releaseWhenHidden = () => {
              if (held !== state) return
              // A fixed delay is not enough on a busy main thread: the fade
              // transition can still be mid-flight when the timer fires. Only
              // give the width back once the whole center is actually
              // transparent, otherwise the reflow would be visible.
              if (Number(getComputedStyle(fadeRoot).opacity) > 0.001) {
                if (performance.now() - state.startedAt > FADE_OUT_MAX_MS) {
                  cancelHold()
                  return
                }
                state.raf = requestAnimationFrame(releaseWhenHidden)
                return
              }
              frame.removeAttribute(holdAttr)
              frame.style.removeProperty(oldGridVar)
              // Wait until the view-tab strip stops changing before fading in.
              // DSH folds overflowed tabs from a ResizeObserver-driven
              // startTransition after the width change; the fold must land
              // while the center is still invisible.
              const settleStartedAt = performance.now()
              const waitForTabs = () => {
                if (held !== state) return
                const elapsed = performance.now() - settleStartedAt
                const waitingForFold = !tabsFit(fadeRoot)
                if ((waitingForFold || elapsed < LAYOUT_SETTLE_MIN_MS) && elapsed < LAYOUT_SETTLE_MAX_MS) {
                  state.raf = requestAnimationFrame(waitForTabs)
                  return
                }
                frame.setAttribute(fadeAttr, 'in')
                state.fadeTimer = setTimeout(() => {
                  if (held !== state) return
                  frame.removeAttribute(fadeAttr)
                  state.fadeRoot.removeAttribute(fadeRootAttr)
                  held = null
                }, FADE_IN_MS + 30)
              }
              state.raf = requestAnimationFrame(waitForTabs)
            }
            state.timer = setTimeout(() => {
              if (held !== state) return
              releaseWhenHidden()
            }, HOLD_MS)
          }

          const observer = new MutationObserver((records) => {
            const collapsedFrames = new Set()
            const oldStyles = new Map()
            for (const record of records) {
              const target = record.target
              if (!(target instanceof HTMLElement)) continue
              if (record.attributeName === 'data-rightbar-collapsed') collapsedFrames.add(target)
              if (record.attributeName === 'style' && record.oldValue && !oldStyles.has(target)) {
                oldStyles.set(target, record.oldValue)
              }
            }

            for (const frame of collapsedFrames) {
              if (!frame.hasAttribute('data-animating') || !frame.style.gridTemplateColumns) {
                frame.removeAttribute(marker)
                continue
              }
              frame.setAttribute(marker, '')
              if (held !== null) {
                // A second toggle arrived mid fade-through: abandon the hold
                // and let this toggle take the plain 1ms track snap.
                const wasHolding = frame.hasAttribute(holdAttr)
                const heldGrid = held.grid
                cancelHold()
                // If the toggle arrived while the old width was still held and
                // the new inline grid is that same width, no track transition
                // can start. Drop the 1ms marker so a following left-sidebar
                // toggle keeps DSH's native easing.
                if (wasHolding && normalizeGrid(frame.style.gridTemplateColumns) === heldGrid) {
                  frame.removeAttribute(marker)
                }
              } else {
                startHold(frame, gridFromStyleText(oldStyles.get(frame)) || lastGrid.get(frame))
              }
            }

            for (const record of records) {
              const target = record.target
              if (!(target instanceof HTMLElement)) continue
              if (record.attributeName === 'data-animating' && !target.hasAttribute('data-animating')) {
                target.removeAttribute(marker)
              }
            }

            // Update after handling this batch, so a toggle in the same React
            // commit still compares against the previous grid value.
            for (const record of records) {
              const target = record.target
              if (!(target instanceof HTMLElement)) continue
              if (record.attributeName === 'style' && target.style.gridTemplateColumns) {
                lastGrid.set(target, target.style.gridTemplateColumns)
              }
            }
          })
          observer.observe(document.documentElement, {
            attributes: true,
            attributeFilter: ['data-animating', 'data-rightbar-collapsed', 'style'],
            attributeOldValue: true,
            subtree: true,
          })

          return () => {
            cancelHold()
            observer.disconnect()
            for (const attr of [marker, holdAttr, fadeAttr, fadeRootAttr]) {
              for (const el of document.querySelectorAll(`[${attr}]`)) el.removeAttribute(attr)
            }
            style.remove()
          }
        }, 'sidebar-lag-fix: fade-through rightbar grid toggles')
      },
    }
  },
})
