# The zine editor (src/editor) as a package: plain Node, no build step. Its one dependency, ws, is fetched
# exactly as package-lock.json pins it.
{ lib, stdenvNoCC, fetchurl, src }:

let
  lock = lib.importJSON (src + "/package-lock.json");
  ws = lock.packages."node_modules/ws";
in
stdenvNoCC.mkDerivation {
  pname = "refactor-editor";
  version = (lib.importJSON (src + "/package.json")).version;
  inherit src;

  wsTarball = fetchurl {
    url = ws.resolved;
    hash = ws.integrity;
  };

  dontConfigure = true;
  dontBuild = true;
  installPhase = ''
    runHook preInstall
    mkdir -p $out/node_modules/ws
    cp -r package.json public plugins server scripts $out/
    tar xzf $wsTarball -C $out/node_modules/ws --strip-components=1
    runHook postInstall
  '';

  meta.description = "refactor: multiplayer zine editor";
}
