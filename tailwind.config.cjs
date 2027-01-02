// Tailwind compilado no build, não mais no navegador: `npm run css:build` gera o
// public/css/tailwind.css (commitado; o teste "tailwind.css está em dia" confere).
// Rode de novo sempre que usar uma classe do Tailwind que ainda não existe no projeto.
module.exports = {
  content: [
    './public/linktree.html',
    './public/pages/admin.html',
    './public/pages/cardapio.html',
    './public/pages/stores.html',
    './public/script/*.js',
    './public/script/admin/*.js',
  ],
  theme: {
    extend: {
      colors: {
        bolaria: {
          sage: '#96B08A',
          forest: '#3D5237',
          sageLight: '#E6EDE2',
          cream: '#FAFBF8',
          caramel: '#C89D54',
          olive: '#688048',
          oliveDark: '#3B4B26',
          creamWarm: '#F5EAC8',
          creamBorder: '#DFC99E',
          gold: '#E3B45A',
          goldHover: '#EBC377',
          goldDark: '#916E2A',
          muted: '#53664C',
          danger: '#B42318',
          dangerSoft: '#FEF3F2',
          warning: '#8A5A00',
          warningSoft: '#FDF6E3',
          success: '#2E6B3E',
          successSoft: '#EBF5EE',
        },
      },
      fontFamily: {
        serif: ['"Playfair Display"', 'Georgia', 'serif'],
        sans: ['"Plus Jakarta Sans"', 'system-ui', 'sans-serif'],
      },
    },
  },
};
