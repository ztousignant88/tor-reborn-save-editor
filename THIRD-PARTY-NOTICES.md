# Third-party notices

- [NotSpecCo's tactics-ogre-tool](https://github.com/NotSpecCo/tactics-ogre-tool/tree/3e38e29579ecd32e279bc1db916d89b5544dd91f) and the community's Nightmare modules are the basis for the generated schema data in `web/data/schemas/`. The TO:R Editor generates and adapts this data using `tools/build_schemas.py` and `tools/schema_findings.json`. The referenced module files are included under `third-party/tactics-ogre-tool/modules/`. See the [GNU GPL v3 license text](third-party/tactics-ogre-tool/LICENSE).
- [Rick “gibbed”'s Gibbed.LetUsClingTogether](https://github.com/gibbed/Gibbed.LetUsClingTogether/tree/2fcac66fa2c202be9082fc4df3455673de36772e) provides game format and archive references. The Python and JavaScript crypt routines (`tools/menu_mods/compiler/torcrypt.py`, `web/js/lib/crypt.js`) are ports of the original implementation. See the [zlib license](third-party/licenses/Gibbed-zlib.txt).
- [Asvel's tacticsogre-datamining](https://github.com/Asvel/tacticsogre-datamining/tree/ceddfa36b1a4118b2650c55d5e5589171cf38f68) provides table and text-format research. See the [Unlicense text](third-party/licenses/Asvel-Unlicense.txt).
- `third-party/licenses/bcdec-MIT.txt` comes with the `third-party` folder shared with the TO:R Editor, whose texture code uses [bcdec](https://github.com/iOrange/bcdec). The save editor does not use it.

Sprites, portraits, icons and text are read from your installed copy of the game when the page shows them. Game art and text keep their original ownership and terms.
