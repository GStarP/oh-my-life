import { createSystem, defaultConfig, defineConfig } from '@chakra-ui/react'

const config = defineConfig({
  globalCss: {
    ':root': {
      '--top': 'var(--safe-area-inset-top, env(safe-area-inset-top, 0px))',
      '--bottom': 'var(--safe-area-inset-bottom, env(safe-area-inset-bottom, 0px))',
    },
    html: {
      bg: 'bg',
      color: 'fg',
      colorPalette: 'gray',
    },
    body: {
      bg: 'bg',
      color: 'fg',
      fontFamily: 'system-ui, sans-serif',
      overscrollBehavior: 'none',
      userSelect: 'none',
      WebkitTapHighlightColor: 'transparent',
      WebkitTouchCallout: 'none',
    },
    'input, textarea': {
      userSelect: 'text',
      accentColor: 'var(--chakra-colors-fg)',
    },
    button: {
      touchAction: 'manipulation',
    },
    '#root': {
      h: '100dvh',
      overflow: 'hidden',
      pt: 'var(--top)',
      pr: 'env(safe-area-inset-right)',
      pb: 'var(--bottom)',
      pl: 'env(safe-area-inset-left)',
    },
  },
  theme: {
    semanticTokens: {
      colors: {
        bg: {
          DEFAULT: { value: { _light: '#f2f2f3', _dark: '#101012' } },
          panel: { value: { _light: '#ffffff', _dark: '#1a1a1e' } },
          sheet: { value: { _light: '#f6f6f8', _dark: '#16161a' } },
          subtle: { value: { _light: '#ffffff', _dark: '#232329' } },
          muted: { value: { _light: '#e9e9ed', _dark: '#25252b' } },
          emphasized: { value: { _light: '#dedee4', _dark: '#303038' } },
          badge: { value: { _light: '#e4e4e8', _dark: '#24242a' } },
          backdrop: { value: { _light: 'rgba(0, 0, 0, 0.56)', _dark: 'rgba(0, 0, 0, 0.72)' } },
          inverted: { value: { _light: '#121214', _dark: '#f5f5f7' } },
          error: { value: { _light: '#fcebe9', _dark: '#3b2022' } },
          warning: { value: { _light: '#fdf1e1', _dark: '#382b1b' } },
        },
        fg: {
          DEFAULT: { value: { _light: '#121214', _dark: '#f5f5f7' } },
          secondary: { value: { _light: '#1f1f23', _dark: '#e2e2e8' } },
          subtle: { value: { _light: '#57575f', _dark: '#a1a1ac' } },
          muted: { value: { _light: '#76767e', _dark: '#8e8e98' } },
          badge: { value: { _light: '#5e5e67', _dark: '#9e9ea9' } },
          inverted: { value: { _light: '#f2f2f3', _dark: '#101012' } },
          error: { value: { _light: '#bf342e', _dark: '#ff9c96' } },
          warning: { value: { _light: '#99580c', _dark: '#f5c078' } },
        },
        border: {
          DEFAULT: { value: { _light: '#e4e4e8', _dark: '#282830' } },
          control: { value: { _light: '#b2b2bb', _dark: '#5c5c68' } },
        },
        gray: {
          solid: { value: { _light: '#121214', _dark: '#f5f5f7' } },
          contrast: { value: { _light: '#ffffff', _dark: '#101012' } },
          fg: { value: { _light: '#1f1f23', _dark: '#e2e2e8' } },
          subtle: { value: { _light: '#e9e9ed', _dark: '#25252b' } },
          muted: { value: { _light: '#dedee4', _dark: '#2e2e36' } },
          emphasized: { value: { _light: '#d2d2da', _dark: '#383842' } },
          focusRing: { value: { _light: '#121214', _dark: '#f5f5f7' } },
          border: { value: { _light: '#e4e4e8', _dark: '#282830' } },
        },
        red: {
          solid: { value: { _light: '#bf342e', _dark: '#e0524c' } },
          contrast: { value: { _light: '#ffffff', _dark: '#ffffff' } },
          fg: { value: { _light: '#bf342e', _dark: '#ff9c96' } },
          subtle: { value: { _light: '#fcebe9', _dark: '#3b2022' } },
          muted: { value: { _light: '#f7dad6', _dark: '#4a272a' } },
        },
        orange: {
          fg: { value: { _light: '#99580c', _dark: '#f5c078' } },
          subtle: { value: { _light: '#fdf1e1', _dark: '#382b1b' } },
        },
        blue: {
          fg: { value: { _light: '#2b5d73', _dark: '#8ec3db' } },
          subtle: { value: { _light: '#e8f1f5', _dark: '#1c2c34' } },
        },
        teal: {
          fg: { value: { _light: '#28615b', _dark: '#89c9c0' } },
          subtle: { value: { _light: '#e6f2f0', _dark: '#1b2d2b' } },
        },
        green: {
          fg: { value: { _light: '#445d36', _dark: '#a4c493' } },
          subtle: { value: { _light: '#eef2e9', _dark: '#222b1f' } },
        },
        purple: {
          fg: { value: { _light: '#5c4473', _dark: '#c2a9db' } },
          subtle: { value: { _light: '#f1edf5', _dark: '#282130' } },
        },
        pink: {
          fg: { value: { _light: '#7d445c', _dark: '#dba5bc' } },
          subtle: { value: { _light: '#f6edf1', _dark: '#302128' } },
        },
        cyan: {
          fg: { value: { _light: '#355c6e', _dark: '#95c2d6' } },
          subtle: { value: { _light: '#ebf1f4', _dark: '#1e2b31' } },
        },
      },
      radii: {
        l1: { value: '{radii.sm}' },
        l2: { value: '{radii.md}' },
        l3: { value: '{radii.lg}' },
      },
    },
    layerStyles: {
      card: { value: { bg: 'bg.panel', borderRadius: 'l3', overflow: 'hidden' } },
      formGroup: { value: { bg: 'bg.subtle', borderRadius: 'l3', py: '1', overflow: 'hidden' } },
      tile: { value: { bg: 'bg.subtle', borderRadius: 'l3' } },
      pill: { value: { bg: 'bg.muted', borderRadius: 'l1', px: '2', py: '0.5' } },
    },
    recipes: {
      button: {
        base: { borderRadius: 'l3', fontWeight: 'medium' },
        variants: {
          size: {
            xs: { borderRadius: 'l2' },
            sm: { borderRadius: 'l2' },
            md: { h: '11', textStyle: 'sm' },
          },
        },
      },
      input: {
        base: { borderRadius: 'l3', '--focus-color': 'colors.fg' },
        variants: {
          variant: {
            subtle: { bg: 'bg.subtle', color: 'fg', borderColor: 'transparent' },
          },
        },
        defaultVariants: { variant: 'subtle', size: 'md' },
      },
      textarea: {
        base: { borderRadius: 'l3', '--focus-color': 'colors.fg' },
        variants: {
          variant: {
            subtle: { bg: 'bg.subtle', color: 'fg', borderColor: 'transparent' },
          },
        },
        defaultVariants: { variant: 'subtle', size: 'md' },
      },
      badge: {
        base: { borderRadius: 'l1', textStyle: 'xs', fontWeight: 'medium', px: '2', py: '0.5' },
      },
    },
    slotRecipes: {
      drawer: {
        slots: defaultConfig.theme!.slotRecipes!.drawer.slots,
        base: {
          backdrop: { bg: 'bg.backdrop' },
          content: { bg: 'bg.sheet', color: 'fg', boxShadow: 'none', pb: 'var(--bottom)' },
          header: { px: '5', pt: '4', pb: '2.5', alignItems: 'center', justifyContent: 'space-between' },
          title: { textStyle: 'lg', fontWeight: 'semibold' },
          body: { px: '5', pt: '1.5', pb: '6' },
        },
        variants: {
          placement: {
            bottom: {
              content: { maxW: 'full', borderTopRadius: '2xl', maxH: '92dvh' },
            },
          },
        },
      },
      dialog: {
        slots: defaultConfig.theme!.slotRecipes!.dialog.slots,
        base: {
          backdrop: { bg: 'bg.backdrop' },
          content: { bg: 'bg.panel', color: 'fg', borderRadius: 'xl', boxShadow: 'none' },
          header: { px: '5', pt: '4', pb: '2' },
          title: { textStyle: 'lg', fontWeight: 'semibold' },
          body: { px: '5', py: '2', textStyle: 'sm', color: 'fg.subtle' },
          footer: { px: '5', pt: '2', pb: '4', gap: '2' },
        },
      },
      tagsInput: {
        slots: defaultConfig.theme!.slotRecipes!.tagsInput.slots,
        base: {
          control: { px: '3.5', pt: '0', pb: '2.5', minH: '9' },
          itemPreview: { color: 'fg.secondary', rounded: 'l1' },
          input: { textStyle: 'sm', px: '1' },
        },
        variants: {
          variant: {
            outline: {
              control: {
                bg: 'transparent',
                borderWidth: '0',
                _focus: { outlineWidth: '0', borderColor: 'transparent' },
              },
              itemPreview: {
                bg: 'transparent',
                borderWidth: '1px',
                borderColor: 'border',
                _highlighted: { bg: 'bg.muted' },
              },
            },
          },
        },
      },
    },
  },
})

export const system = createSystem(defaultConfig, config)
