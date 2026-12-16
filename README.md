```text
                     ><<                   ><<
                   ><                      ><<
>< ><<<   ><<    ><>< ><   ><<       ><<<><>< ><   ><<    >< ><<<
 ><<    ><   ><<   ><<   ><<  ><<  ><<     ><<   ><<  ><<  ><<
 ><<   ><<<<< ><<  ><<  ><<   ><< ><<      ><<  ><<    ><< ><<
 ><<   ><          ><<  ><<   ><<  ><<     ><<   ><<  ><<  ><<
><<<     ><<<<     ><<    ><< ><<<   ><<<   ><<    ><<    ><<<
```

## multiplayer zine editor

- [collaborate in real time](src/editor/) over websockets with live cursors, selections and text edits
- compose two-page a7 spreads with freely positioned text, images and vector shapes
- preview the zine in webgl and generate [print-ready pdfs for four copies on double-sided a4](docs/hosting.md#printing)
- extend the editor with [javascript plugins](docs/plugins.md) and [programmable multiplayer bots](docs/bots.md)
- browse [persistent version history](docs/hosting.md#versions) and restore shared document snapshots

## quick start

```sh
git clone https://github.com/cccccccccccccccccnrd/refactor.git && cd refactor/src/editor && npm ci && npm start
```
