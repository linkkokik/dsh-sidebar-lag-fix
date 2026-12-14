window.__ModuleLoader__.load({
  id: 'dsh-sidebar-lag-fix',
  factory() {
    const styleId = 'dsh-sidebar-lag-fix'
    const marker = 'data-dsh-rightbar-snap'
    const holdAttr = 'data-dsh-rightbar-hold'
    const fadeAttr = 'data-dsh-rightbar-fade'
    const oldGridVar = '--dsh-sidebar-old-grid'
    const HOLD_MS = 200
    const FADE_IN_MS = 180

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
      `[${fadeAttr}] [data-chat-flow] {`,
      '  will-change: opacity;',
      '}',
      `[${fadeAttr}="out"] [data-chat-flow] {`,
      '  opacity: 0;',
      '  transition: opacity 90ms ease-out;',
      '}',
      `[${fadeAttr}="in"] [data-chat-flow] {`,
      '  opacity: 1;',
      `  transition: opacity ${FADE_IN_MS}ms ease-in;`,
      '}',
      '@media (prefers-reduced-motion: reduce) {',
      `  [${fadeAttr}] [data-chat-flow] {`,
      '    opacity: 1;',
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
          for (const attr of [marker, holdAttr, fadeAttr]) {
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

          let held = null
          const cancelHold = () => {
            if (held === null) return
            const state = held
            clearTimeout(state.timer)
            clearTimeout(state.fadeTimer)
            if (state.raf) cancelAnimationFrame(state.raf)
            state.frame.removeAttribute(holdAttr)
            state.frame.removeAttribute(fadeAttr)
            state.frame.style.removeProperty(oldGridVar)
            held = null
          }

          const startHold = (frame, oldGrid) => {
            if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
            if (!document.querySelector('[data-chat-flow]')) return
            if (!oldGrid) return

            frame.style.setProperty(oldGridVar, oldGrid)
            frame.setAttribute(holdAttr, '')
            frame.setAttribute(fadeAttr, 'out')

            const state = { frame, timer: 0, fadeTimer: 0, raf: 0 }
            held = state
            state.timer = setTimeout(() => {
              if (held !== state) return
              // The conversation is at opacity 0 now: let the single reflow
              // happen while it is invisible. The 1ms transition still fires
              // transitionend so DSH clears data-animating normally.
              frame.removeAttribute(holdAttr)
              frame.style.removeProperty(oldGridVar)
              state.raf = requestAnimationFrame(() => {
                if (held !== state) return
                state.raf = requestAnimationFrame(() => {
                  if (held !== state) return
                  frame.setAttribute(fadeAttr, 'in')
                  state.fadeTimer = setTimeout(() => {
                    if (held !== state) return
                    frame.removeAttribute(fadeAttr)
                    held = null
                  }, FADE_IN_MS + 40)
                })
              })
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
                cancelHold()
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
            for (const attr of [marker, holdAttr, fadeAttr]) {
              for (const el of document.querySelectorAll(`[${attr}]`)) el.removeAttribute(attr)
            }
            style.remove()
          }
        }, 'sidebar-lag-fix: fade-through rightbar grid toggles')
      },
    }
  },
})
