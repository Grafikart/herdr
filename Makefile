HERDR_APP_HOME ?= $(HOME)/.config/herdr-app

.PHONY: install
install:
	mkdir -p "$(HERDR_APP_HOME)/layouts" "$(HERDR_APP_HOME)/mods"
	stow --dir=. --target="$(HERDR_APP_HOME)/layouts" layouts
	stow --dir=. --target="$(HERDR_APP_HOME)/mods" mods
