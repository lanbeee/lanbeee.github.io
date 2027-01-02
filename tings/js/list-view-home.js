// Topic chips, search UI, summary copy, cards, swipe gestures, and quick actions.
//
// This file renders the home list view (topic chips, search, summary copy,
// cards, swipe gestures, and quick actions). Annotated for a React Native port:
//   - RENDER  -> React functional components
//   - HANDLER -> onPress / onChange callbacks
//   - WIRE    -> useEffect setup hooks
//   - PURE    -> plain helper modules / selectors
//   - HYBRID  -> split into state hooks + presentational components

// PURE: build icon markup string
function iconHtml(h,c){
  if(h.emoji)return `<span class="emoji-mark">${escapeHtml(h.emoji)}</span>`;
  return `<i class="ti ${defaultIcon(isEventItem(h)?'event':h.type)}" style="color:${c.icon};" aria-hidden="true"></i>`;
}

// PURE: get normalized topic list
function topicOptions(){
  return normalizeTopics((sortSettings || loadSortSettings()).topics);
}

// PURE: read selected topics from DOM
function selectedTopicsFrom(containerId){
  const wrap = $(containerId);
  if(!wrap)return [];
  return [...wrap.querySelectorAll('.topic-chip.on[data-topic]')].map(btn=>btn.dataset.topic);
}

// PURE: read selected add-topic chips
function selectedAddTopics(){
  if(typeof _addDeferredOptions !== 'undefined' && _addDeferredOptions)return _addDeferredOptions.topics.slice();
  return selectedTopicsFrom('ting-tag-chips');
}

// PURE: registry locations from settings (all, including temporary — for lookup/planner)
function locationOptions(){
  return locationsForDisplay((sortSettings || loadSortSettings()).locations);
}

// PURE: selectable locations for item pickers (saved + any temp already on this item)
function selectableLocationOptions(selectedIds = []){
  const raw = (sortSettings || loadSortSettings()).locations;
  return typeof selectableLocationsForDisplay === 'function'
    ? selectableLocationsForDisplay(raw, selectedIds)
    : locationsForDisplay(raw);
}

// PURE: look up a location by id
function locationById(id,registry = locationOptions()){
  const clean = cleanLocationId(id);
  if(!clean)return null;
  return registry.find(loc=>loc.id === clean) || null;
}

// PURE: read selected location ids from a chip row
function selectedLocationIdsFrom(containerId){
  const wrap = $(containerId);
  if(!wrap)return [];
  return [...wrap.querySelectorAll('.location-chip.on[data-location-id]')].map(btn=>btn.dataset.locationId);
}

// PURE: selected locations on the add sheet
function selectedLocationIds(){
  if(typeof _addDeferredOptions !== 'undefined' && _addDeferredOptions)return _addDeferredOptions.locationIds.slice();
  return selectedLocationIdsFrom('ting-tag-chips');
}

// PURE: read selected location type/category keys from a chip row
function selectedLocationTypesFrom(containerId){
  const wrap = $(containerId);
  if(!wrap)return [];
  return [...wrap.querySelectorAll('.location-type-chip-btn.on[data-location-type]')].map(btn=>btn.dataset.locationType);
}

function selectedLocationTypes(){
  if(typeof _addDeferredOptions !== 'undefined' && _addDeferredOptions)return (_addDeferredOptions.locationTypes || []).slice();
  return selectedLocationTypesFrom('ting-tag-chips');
}

function selectedAnywhereFrom(containerId){
  const wrap = $(containerId);
  if(!wrap)return true;
  return wrap.querySelector('[data-anywhere]')?.classList.contains('on')
    ?? wrap.dataset.anywhereAllowed === '1';
}

function selectedAnywhere(){
  if(typeof _addDeferredOptions !== 'undefined' && _addDeferredOptions)return Boolean(_addDeferredOptions.anywhereAllowed);
  return selectedAnywhereFrom('ting-tag-chips');
}

// Conditional place selection stays separate from ranking. Keep saved rankings
// in the draft so switching back to a regular rhythm does not discard them.
function syncOpportunityAnywhereChip(containerId){
  const wrap = $(containerId);
  const chip = wrap?.querySelector('[data-anywhere]');
  if(!chip)return;
  const optional = isLocationConditionControl(wrap);
  chip.classList.remove('is-pending');
  chip.hidden = optional;
  chip.lastChild.textContent = 'anywhere';
  chip.setAttribute('aria-pressed',String(chip.classList.contains('on')));
  chip.title = 'Not tied to one place';
  if(wrap.closest('.opportunity-mode')){
    const hint = containerId === 'ting-tag-chips'
      ? $('add-topics-section').querySelector('.field-hint') : $('detail-places-hint');
    hint.hidden = true;
  }
}

function toggleAnywhereChip(containerId){
  const wrap = $(containerId);
  const optional = isLocationConditionControl(wrap);
  renderTagChips(containerId,selectedTopicsFrom(containerId),
    optional ? [] : selectedLocationIdsFrom(containerId),null,
    optional ? {} : selectedLocationPrefsFrom(containerId),
    optional || !selectedAnywhereFrom(containerId),
    optional ? [] : selectedLocationTypesFrom(containerId));
}

function placeChipsChosen(containerId){
  return selectedLocationIdsFrom(containerId).length > 0 || selectedLocationTypesFrom(containerId).length > 0;
}

// Picking the first place means "there", so it replaces anywhere; removing the
// last one goes back to anywhere. Anywhere can still be turned on beside places.
function anywhereAfterPlaceChange(containerId,hadPlace,hasPlace){
  return hadPlace === hasPlace ? selectedAnywhereFrom(containerId) : !hasPlace;
}

function toggleLocationTypeChip(e){
  const btn = e.target.closest('.location-type-chip-btn[data-location-type]');
  if(!btn)return;
  const wrap = btn.closest('.topic-chip-row');
  if(!wrap)return;
  const key = btn.dataset.locationType;
  const current = new Set(selectedLocationTypesFrom(wrap.id));
  const hadPlace = placeChipsChosen(wrap.id);
  if(current.has(key))current.delete(key);
  else current.add(key);
  const selectedIds = selectedLocationIdsFrom(wrap.id);
  const hasPlace = selectedIds.length > 0 || current.size > 0;
  const anywhere = isLocationConditionControl(wrap)
    ? !hasPlace
    : anywhereAfterPlaceChange(wrap.id,hadPlace,hasPlace);
  renderTagChips(wrap.id,selectedTopicsFrom(wrap.id),selectedIds,null,
    selectedLocationPrefsFrom(wrap.id),anywhere,[...current]);
  if(wrap.id === 'detail-place-chips')setDetailDirty();
}

/** PURE: read locationPrefs map from chip data-pref attributes. */
function selectedLocationPrefsFrom(containerId){
  const wrap = $(containerId);
  if(!wrap)return {};
  const out = {};
  wrap.querySelectorAll('.location-chip.on[data-location-id]').forEach(btn=>{
    const level = btn.dataset.pref;
    if(LOCATION_PREF_LEVELS.includes(level))out[btn.dataset.locationId] = level;
  });
  return out;
}

function selectedLocationPrefs(){
  if(typeof _addDeferredOptions !== 'undefined' && _addDeferredOptions)return {...(_addDeferredOptions.locationPrefs || {})};
  return selectedLocationPrefsFrom('ting-tag-chips');
}

// RENDER: compact chip rows expand for search and a complete selection list.
// Selected chips stay visible during search. A container may opt into one kind so the
// detail sheet can keep schedule places separate from identity topics.
function filterTagChoices(row){
  const query = row.querySelector('.tag-search')?.value.trim().toLocaleLowerCase() || '';
  let matches = 0;
  let selected = 0;
  row.querySelectorAll('[data-topic], [data-location-id], [data-location-type], [data-anywhere]').forEach(btn=>{
    const on = btn.classList.contains('on');
    const searchText = btn.dataset.searchText || btn.dataset.topic || btn.dataset.locationName || 'anywhere';
    const match = searchText.toLocaleLowerCase().includes(query);
    const unavailable = row.dataset.preferenceOnly === '1' && (!on || btn.hasAttribute('data-location-type'));
    btn.hidden = unavailable || (!on && !match) || (btn.hasAttribute('data-anywhere') && row.dataset.hideAnywhere === '1');
    if(on && !btn.hidden)selected++;
    if(match && !unavailable && !btn.hidden)matches++;
  });
  const expanded = row.classList.contains('is-expanded');
  row.querySelector('.tag-selection-count').textContent = expanded ? `${selected} selected` : String(selected);
  const toggle = row.querySelector('.tag-picker-toggle');
  toggle.setAttribute('aria-label',`${expanded ? 'Collapse' : 'Browse'} ${row.dataset.tagKind}, ${selected} selected`);
  const summary = row.closest('.add-topic-disclosure')?.querySelector('summary');
  if(summary)summary.textContent = selected ? `Topics · ${selected} selected` : 'Topics (optional)';
  const empty = row.querySelector('.tag-search-empty');
  empty.hidden = !expanded || !query || matches > 0;
}

function setTagPickerExpanded(row,expanded){
  row.classList.toggle('is-expanded',expanded);
  row.querySelector('.tag-picker-toggle').setAttribute('aria-expanded',String(expanded));
  const input = row.querySelector('.tag-search');
  input.hidden = !expanded;
  if(!expanded)input.value = '';
  filterTagChoices(row);
}

function addTagSearch(row,kind,containerId,value = '',expanded = false){
  row.dataset.tagKind = kind;
  row.classList.toggle('is-expanded',expanded);
  const head = document.createElement('button');
  head.type = 'button';
  head.className = 'tag-picker-toggle';
  head.setAttribute('aria-expanded',String(expanded));
  head.setAttribute('aria-controls',`${containerId}-${kind}-search`);
  head.innerHTML = `<i class="ti ti-selector" aria-hidden="true"></i><span>${kind}</span><span class="tag-selection-count"></span><span class="tag-picker-action">done</span>`;
  head.addEventListener('click',()=>{
    if(!row._sg)setTagPickerExpanded(row,!row.classList.contains('is-expanded'));
  });
  const input = document.createElement('input');
  input.type = 'search';
  input.id = `${containerId}-${kind}-search`;
  input.className = 'tag-search';
  input.hidden = !expanded;
  input.placeholder = `Search ${kind}`;
  input.setAttribute('aria-label',`Search ${kind}`);
  input.autocomplete = 'off';
  input.spellcheck = false;
  input.enterKeyHint = 'search';
  input.value = value;
  input.addEventListener('input',()=>filterTagChoices(row));
  input.addEventListener('keydown',e=>{
    if(e.key === 'Enter'){
      e.preventDefault();
      input.blur();
    }else if(e.key === 'Escape'){
      e.preventDefault();
      e.stopPropagation();
      if(input.value){
        input.value = '';
        filterTagChoices(row);
      }else{
        setTagPickerExpanded(row,false);
        head.focus();
      }
    }
  });
  const empty = document.createElement('p');
  empty.className = 'field-hint tag-search-empty';
  empty.setAttribute('role','status');
  empty.textContent = `No ${kind} match your search. Selected ${kind} stay visible.`;
  empty.hidden = true;
  row.prepend(head,input);
  row.append(empty);
}

// Location pref cycle: off → on → little → high → avoid → off
// Detail paints ask for the same chip rows several times per open (schedule
// places, conditions, minimal layout). A matching signature skips the DOM
// rebuild and its forced scroll reads for unchanged inputs; the previous
// render already left exactly that markup in place.
const renderTagChipsSigs = new WeakMap();
const tagRowScrollLeft = new WeakMap();
function renderTagChips(containerId,selectedTopics = [],selectedLocIds = [],preferredLocId = null,locationPrefs = null,anywhereAllowed = null,selectedLocTypes = null){
  const wrap = $(containerId);
  if(!wrap)return;
  const content = wrap.dataset.tagContent;
  const needPlaces = content !== 'topics';
  const needTopics = content !== 'places';
  const allLocations = needPlaces ? locationOptions() : [];
  const resolvedLocTypes = !needPlaces ? []
    : selectedLocTypes === null
      ? selectedLocationTypesFrom(containerId)
      : (typeof normalizeLocationTypes === 'function' ? normalizeLocationTypes(selectedLocTypes) : []);
  const signature = JSON.stringify([
    needTopics ? selectedTopics : null,
    needPlaces ? selectedLocIds : null,
    needPlaces ? resolvedLocTypes : null,
    needPlaces ? preferredLocId : null,
    needPlaces ? locationPrefs : null,
    needPlaces ? anywhereAllowed : null,
    needPlaces ? wrap.dataset.anywhereAllowed : null,
    needPlaces ? wrap.dataset.locationChoiceMode : null,
    content,
    selectedType,$('ting-repeat-mode')?.value || '',
    // The condition trigger rewrites chips after render (ranking marks, the
    // anywhere chip), so its state is part of the visible result.
    needPlaces ? String(isLocationConditionControl(wrap)) : '',
    needTopics ? topicOptions().join('\u0002') : '',
    needPlaces ? allLocations.map(loc=>`${loc.id}\u0001${loc.name}\u0001${loc.placeType || ''}\u0001${loc.environment || ''}\u0001${loc.temporary ? 1 : 0}`).join('\u0002') : ''
  ]);
  if(renderTagChipsSigs.get(wrap) === signature)return;
  renderTagChipsSigs.set(wrap,signature);
  const previousPlaces = needPlaces ? wrap.querySelector('.tag-row-places') : null;
  const previousTopics = needTopics ? wrap.querySelector('.tag-row-topics') : null;
  const placeQuery = previousPlaces?.querySelector('.tag-search')?.value || '';
  const topicQuery = previousTopics?.querySelector('.tag-search')?.value || '';
  const placesExpanded = previousPlaces?.classList.contains('is-expanded');
  const topicsExpanded = previousTopics?.classList.contains('is-expanded');
  // The scroll event can lag a chip click. Read the live position on edits,
  // and use the tracked position during Detail's batched field paint.
  const inDetailBatch = typeof _detailOpeningBatch !== 'undefined' && _detailOpeningBatch;
  const placeScroll = placesExpanded ? 0 : (inDetailBatch ? tagRowScrollLeft.get(previousPlaces) : previousPlaces?.scrollLeft);
  const topicScroll = topicsExpanded ? 0 : (inDetailBatch ? tagRowScrollLeft.get(previousTopics) : previousTopics?.scrollLeft);
  const focusedSearch = document.activeElement?.matches('.tag-search')
    ? document.activeElement.closest('.tag-row') : null;
  const restoreSearch = focusedSearch && wrap.contains(focusedSearch)
    ? (focusedSearch.classList.contains('tag-row-places') ? '.tag-row-places' : '.tag-row-topics') : null;
  const activeChip = wrap.contains(document.activeElement) ? document.activeElement : null;
  const placeFocus = !needPlaces ? '' : (activeChip?.hasAttribute('data-anywhere') ? '[data-anywhere]'
    : activeChip?.dataset.locationId ? `[data-location-id="${CSS.escape(activeChip.dataset.locationId)}"]`
    : activeChip?.dataset.locationType ? `[data-location-type="${CSS.escape(activeChip.dataset.locationType)}"]` : '');
  const prevTopicOpen = needTopics ? (wrap.querySelector('.add-topic-disclosure')?.open || false) : false;
  const selectedLocs = needPlaces ? normalizeLocationIds(selectedLocIds,allLocations) : [];
  const selectedSet = needTopics ? new Set(normalizeTopics(selectedTopics).map(topic=>topic.toLowerCase())) : null;
  // Keep the search, choices, and create action in keyboard reading order.
  wrap.innerHTML = '';
  const locRow = document.createElement('div');
  locRow.className = 'tag-row tag-row-places';
  const topicRow = document.createElement('div');
  topicRow.className = 'tag-row tag-row-topics';
  // Scroll guard: prevents accidental chip taps while scrolling the sheet.
  // Sets a flag on the row as soon as touch displacement (finger movement)
  // is detected. The flag lingers for 500ms to cover the synthetic click
  // that mobile browsers fire after touchend. The click handlers in main.js
  // check this flag and bail if set.
  function addScrollGuard(row){
    var timer, sx = null, sy = null, moved = false;
    // Once this drag settles, later focus or programmatic scrolls must
    // not re-arm the guard and eat the next deliberate click.
    function arm(){
      row._sg = 1;
      clearTimeout(timer);
      timer = setTimeout(()=>{ row._sg = 0; moved = false; },500);
    }
    row.addEventListener('pointerdown',()=>{
      clearTimeout(timer);
      row._sg = 0;
      moved = false;
    },{passive:true});
    row.addEventListener('touchstart',function(e){
      var t = e.changedTouches[0];
      sx = t.clientX; sy = t.clientY; moved = false;
    },{passive:true});
    row.addEventListener('touchmove',function(e){
      var t = e.changedTouches[0];
      if(sx == null)return;
      if(Math.abs(t.clientX - sx) > 8 || Math.abs(t.clientY - sy) > 8){
        moved = true;
        arm();
      }
    },{passive:true});
    row.addEventListener('touchend',function(){ sx = null; },{passive:true});
    row.addEventListener('touchcancel',function(){ sx = null; },{passive:true});
    // Only a real drag counts. Programmatic scrollLeft, and the tiny scroll
    // a phone tap can emit, must not swallow the next click — that blocked
    // cycling a place through allowed / preferred / avoid.
    row.addEventListener('scroll',()=>{
      tagRowScrollLeft.set(row,row.scrollLeft);
      if(moved)arm();
    },{passive:true});
  }
  if(needPlaces){
    // Only show saved places + temporary places already attached to THIS item.
    const locations = selectableLocationOptions(selectedLocs);
    const selectedTypeSet = new Set(resolvedLocTypes);
    const resolvedPrefIds = typeof habitResolvedLocationIds === 'function'
      ? habitResolvedLocationIds({locationIds:selectedLocs,locationTypes:resolvedLocTypes},allLocations)
      : selectedLocs;
    const prefs = normalizeLocationPrefs(locationPrefs,resolvedPrefIds,preferredLocId);
    const anywhereOn = anywhereAllowed == null
      ? (wrap.dataset.anywhereAllowed ? wrap.dataset.anywhereAllowed === '1' : (selectedLocs.length === 0 && resolvedLocTypes.length === 0))
      : Boolean(anywhereAllowed);
    wrap.dataset.anywhereAllowed = anywhereOn ? '1' : '0';
    const selectedLocSet = new Set(selectedLocs);
    const orderedLocations = locations.slice().sort((a,b)=>{
      const aOn = selectedLocSet.has(a.id) ? 0 : 1;
      const bOn = selectedLocSet.has(b.id) ? 0 : 1;
      if(aOn !== bOn)return aOn - bOn;
      return compareLocationNames(a,b);
    });
    const categoryChoices = typeof locationCategoryChoices === 'function'
      ? locationCategoryChoices(allLocations, resolvedLocTypes).sort((a,b)=>{
        const aOn = selectedTypeSet.has(a.key) ? 0 : 1;
        const bOn = selectedTypeSet.has(b.key) ? 0 : 1;
        return aOn - bOn;
      })
      : [];
    const anywhereHtml = locations.length > 0 || categoryChoices.length > 0 || wrap.closest('.opportunity-mode')
      ? `<button type="button" class="topic-chip location-chip anywhere-chip ${anywhereOn ? 'on' : ''}" data-anywhere="" title="Not tied to one place"><i class="ti ti-world" aria-hidden="true"></i>anywhere</button>`
      : '';
    const showPlaceRanks = !isLocationConditionControl(wrap);
    const locHtml = orderedLocations.map(loc=>{
      const on = selectedLocSet.has(loc.id);
      const level = prefs[loc.id] || '';
      const title = !on ? (loc.temporary ? 'one-off place' : 'place')
        : level === 'high' ? 'high preference'
        : level === 'little' ? 'little preference'
        : level === 'avoid' ? 'avoid if possible'
        : 'allowed';
      const effEnv = typeof effectiveLocationEnvironment === 'function' ? effectiveLocationEnvironment(loc) : '';
      const searchText = [
        loc.name,
        loc.placeType && typeof placeTypeLabel === 'function' ? placeTypeLabel(loc.placeType) : loc.placeType,
        effEnv && typeof locationEnvironmentLabel === 'function' ? locationEnvironmentLabel(effEnv) : ''
      ].filter(Boolean).join(' ');
      return `<button type="button" class="topic-chip location-chip ${on ? 'on' : ''} ${level ? `pref-${level}` : ''}${loc.temporary ? ' is-temp-place' : ''}" data-location-name="${escapeHtml(loc.name)}" data-search-text="${escapeHtml(searchText)}" data-location-id="${escapeHtml(loc.id)}" data-pref="${escapeHtml(level)}" title="${title}"><i class="ti ${loc.temporary ? 'ti-clock-hour-4' : 'ti-map-pin'}" aria-hidden="true"></i><span class="location-chip-name">${escapeHtml(loc.name)}</span>${loc.temporary ? '<small class="place-temp-tag">one-off</small>' : ''}${on && showPlaceRanks ? `<small class="place-rank">${title}</small>` : ''}</button>`;
    }).join('');
    const typeHtml = categoryChoices.map(choice=>{
      const on = selectedTypeSet.has(choice.key);
      const countLabel = choice.count ? ` · ${choice.count}` : '';
      return `<button type="button" class="topic-chip location-type-chip-btn ${on ? 'on' : ''}${choice.kind === 'env' ? ' is-env' : ''}" data-location-type="${escapeHtml(choice.key)}" data-search-text="${escapeHtml(`${choice.label} ${choice.key.replace(/^env:/,'')}`)}" aria-pressed="${on}" title="Allow ${escapeHtml(choice.label.toLowerCase())} (${choice.count} saved ${choice.count === 1 ? 'place' : 'places'})"><span class="loc-type-emoji" aria-hidden="true">${escapeHtml(choice.emoji)}</span><span class="location-chip-name">${escapeHtml(choice.label)}</span><small class="place-type-count">${escapeHtml(countLabel)}</small></button>`;
    }).join('');
    locRow.insertAdjacentHTML('beforeend',anywhereHtml + locHtml + typeHtml);
    locRow.appendChild(createAddLocationPill());
    addTagSearch(locRow,'places',containerId,placeQuery,placesExpanded);
    addScrollGuard(locRow);
  }
  if(needTopics){
    // The registry and an item's saved topics each have their own size limit.
    // Merging must not truncate saved selections when the registry is full.
    const topics = [...new Map([...normalizeTopics(selectedTopics),...topicOptions()]
      .map(topic=>[topic.toLowerCase(),topic])).values()];
    const orderedTopics = topics.slice().sort((a,b)=>{
      const aOn = selectedSet.has(String(a).toLowerCase()) ? 0 : 1;
      const bOn = selectedSet.has(String(b).toLowerCase()) ? 0 : 1;
      if(aOn !== bOn)return aOn - bOn;
      return String(a).localeCompare(String(b),undefined,{sensitivity:'base',numeric:true});
    });
    const topicHtml = orderedTopics.map(topic=>{
      const on = selectedSet.has(topic.toLowerCase());
      return `<button type="button" class="topic-chip ${on ? 'on' : ''}" data-topic="${escapeHtml(topic)}" aria-pressed="${on}">${escapeHtml(topic)}</button>`;
    }).join('');
    topicRow.insertAdjacentHTML('beforeend',topicHtml);
    if(containerId !== 'default-topics-chips')topicRow.appendChild(createAddTopicPill());
    addTagSearch(topicRow,'topics',containerId,topicQuery,topicsExpanded);
    addScrollGuard(topicRow);
  }
  wrap.appendChild(locRow);
  if(needTopics && containerId === 'ting-tag-chips' && selectedType === 'keepup'
    && $('ting-repeat-mode')?.value === 'opportunity'){
    const disclosure = document.createElement('details');
    disclosure.className = 'add-topic-disclosure';
    disclosure.open = prevTopicOpen || selectedSet.size > 0;
    const summary = document.createElement('summary');
    summary.textContent = selectedSet.size ? `Topics · ${selectedSet.size} selected` : 'Topics (optional)';
    disclosure.append(summary,topicRow);
    wrap.appendChild(disclosure);
  }else wrap.appendChild(topicRow);
  if(needPlaces)applyTagChipLocationMode(wrap,selectedLocs);
  if(!needTopics)topicRow.hidden = true;
  if(!needPlaces)locRow.hidden = true;
  if(needPlaces && typeof syncOpportunityAnywhereChip === 'function')syncOpportunityAnywhereChip(containerId);
  if(needPlaces)filterTagChoices(locRow);
  if(needTopics)filterTagChoices(topicRow);
  // Fresh rows already rest at 0; only a kept scroll position needs writing
  // (each scrollLeft write forces a layout pass).
  if(!placesExpanded && placeScroll){
    locRow.scrollLeft = placeScroll;
    tagRowScrollLeft.set(locRow,locRow.scrollLeft);
  }
  if(!topicsExpanded && topicScroll){
    topicRow.scrollLeft = topicScroll;
    tagRowScrollLeft.set(topicRow,topicRow.scrollLeft);
  }
  if(placeFocus){
    const chip = locRow.querySelector(placeFocus);
    (chip && !chip.hidden ? chip : locRow.querySelector('.tag-picker-toggle')).focus({preventScroll:true});
  }
  if(restoreSearch)wrap.querySelector(`${restoreSearch} .tag-search`)?.focus({preventScroll:true});
}

// RENDER: allowed view edits which places are valid for the general time
// window. Preferred view ranks those places. Specific option rows carry their
// own place and optional preference.
function applyTagChipLocationMode(wrap,selectedLocIds = selectedLocationIdsFrom(wrap && wrap.id)){
  if(!wrap)return;
  const optional = isLocationConditionControl(wrap);
  const preferenceOnly = !optional && wrap.dataset.locationChoiceMode === 'preference';
  const selected = new Set(normalizeLocationIds(selectedLocIds));
  const add = wrap.querySelector('[data-location-add]');
  const anywhere = wrap.querySelector('[data-anywhere]');
  if(add)add.hidden = preferenceOnly;
  if(anywhere)anywhere.hidden = preferenceOnly;
  wrap.querySelectorAll('.location-type-chip-btn[data-location-type]').forEach(btn=>{
    btn.hidden = preferenceOnly;
  });
  wrap.querySelectorAll('.location-chip[data-location-id]').forEach(btn=>{
    btn.hidden = preferenceOnly && !selected.has(btn.dataset.locationId);
    btn.setAttribute('aria-pressed',String(selected.has(btn.dataset.locationId)));
    if(optional){
      btn.querySelector('.location-chip-name').textContent = btn.dataset.locationName;
      btn.title = selected.has(btn.dataset.locationId) ? 'Selected — tap to remove' : 'Tap to select';
      btn.classList.remove('pref-little','pref-high','pref-avoid');
    }
  });
  const placeRow = wrap.querySelector('.tag-row-places');
  if(placeRow){
    placeRow.hidden = preferenceOnly && selected.size === 0;
    placeRow.dataset.preferenceOnly = preferenceOnly ? '1' : '0';
    placeRow.dataset.hideAnywhere = preferenceOnly || optional ? '1' : '0';
    filterTagChoices(placeRow);
  }
}

// HANDLER: toggle a location chip — off → on → little → high → avoid → off
function toggleLocationChip(e){
  const btn = e.target.closest('.location-chip[data-location-id]');
  if(!btn)return;
  const wrap = btn.closest('.topic-chip-row');
  if(!wrap)return;
  const level = btn.dataset.pref || '';
  const isOn = btn.classList.contains('on');
  const hadPlace = placeChipsChosen(wrap.id);
  const preferenceOnly = wrap.dataset.locationChoiceMode === 'preference';
  // For regular habits, Preferred only ranks places already allowed. Other
  // regular views, including Allowed, cycle
  // off → allowed → little → high → avoid → off.
  if(isLocationConditionControl(wrap)){
    btn.classList.toggle('on');
    const selected = selectedLocationIdsFrom(wrap.id);
    renderTagChips(wrap.id,selectedTopicsFrom(wrap.id),selected,null,
      selectedLocationPrefsFrom(wrap.id),selected.length === 0);
    if(wrap.id === 'detail-place-chips')setDetailDirty();
    return;
  }
  if(preferenceOnly){
    btn.classList.add('on');
    btn.dataset.pref = level === '' ? 'little'
      : level === 'little' ? 'high'
      : level === 'high' ? 'avoid'
      : '';
  }else if(!isOn){
    btn.classList.add('on');
    btn.dataset.pref = '';
  }else if(level === ''){
    btn.dataset.pref = 'little';
  }else if(level === 'little'){
    btn.dataset.pref = 'high';
  }else if(level === 'high'){
    btn.dataset.pref = 'avoid';
  }else{
    btn.classList.remove('on');
    btn.dataset.pref = '';
  }
  const selected = selectedLocationIdsFrom(wrap.id);
  const prefs = selectedLocationPrefsFrom(wrap.id);
  renderTagChips(wrap.id,selectedTopicsFrom(wrap.id),selected,null,prefs,
    anywhereAfterPlaceChange(wrap.id,hadPlace,placeChipsChosen(wrap.id)));
  if(wrap.id === 'detail-place-chips')setDetailDirty();
}

// PURE: resolve the place a home/agenda card is treated as being at.
function cardLocationId(h,agendaRow){
  if(agendaRow && agendaRow.locationId)return agendaRow.locationId;
  const registry = locationOptions();
  const ids = typeof habitDisplayLocationIds === 'function'
    ? habitDisplayLocationIds(h,registry)
    : normalizeLocationIds(h && h.locationIds,registry);
  if(!ids.length)return null;
  return pickHabitLocationId(h,null,registry,normalizeTravelMode((sortSettings || {}).defaultTravelMode)) || ids[0];
}

// PURE: shared topic/place filter choice lists used by home and calendar.

// PURE: multi-select filter value primitives. A filter dimension stores 'all'
// when unset, a single string key when 1 value is active, or an array of 2+
// unique keys when multiple values are selected (OR within a group, AND across
// groups). Keeping 0/1 values as strings preserves external test/caller contracts.
const FILTER_DIMENSIONS = ['when','type','priority','location','topic','duration','trait'];
const FILTER_PRIORITY_LEGACY = {
  important:['p0','p1'],
  normal:['p2'],
  wait:['p3','p4','p5']
};

function filterSelectedKeys(value){
  if(!value || value === 'all')return [];
  const raw = Array.isArray(value) ? value : [value];
  const out = [];
  const seen = new Set();
  for(const item of raw){
    const s = String(item || '').trim();
    if(!s || s === 'all')continue;
    if(seen.has(s))continue;
    seen.add(s);
    out.push(s);
  }
  return out;
}

function packFilterKeys(keys){
  const clean = filterSelectedKeys(keys);
  if(!clean.length)return 'all';
  if(clean.length === 1)return clean[0];
  return clean;
}

function cloneFilterValue(value){
  return Array.isArray(value) ? value.slice() : (value || 'all');
}

function filterValuesEqual(a, b){
  const ka = filterSelectedKeys(a);
  const kb = filterSelectedKeys(b);
  if(ka.length !== kb.length)return false;
  for(let i = 0; i < ka.length; i += 1)if(ka[i] !== kb[i])return false;
  return true;
}

function filterHasKey(value, key, {caseInsensitive = false} = {}){
  const keys = filterSelectedKeys(value);
  if(!key || key === 'all')return keys.length === 0;
  if(!caseInsensitive)return keys.includes(key);
  const needle = String(key).toLowerCase();
  return keys.some(k=>k.toLowerCase() === needle);
}

function toggleFilterValue(current, key, {caseInsensitive = false} = {}){
  if(!key || key === 'all')return 'all';
  const keys = filterSelectedKeys(current);
  const needle = caseInsensitive ? String(key).toLowerCase() : String(key);
  const idx = keys.findIndex(k=>(caseInsensitive ? k.toLowerCase() : k) === needle);
  if(idx >= 0){
    const next = keys.slice(0, idx).concat(keys.slice(idx + 1));
    return packFilterKeys(next);
  }
  return packFilterKeys([...keys, String(key)]);
}

function removeFilterValue(current, key, {caseInsensitive = false} = {}){
  if(!key || key === '1' || key === 'all')return 'all';
  const keys = filterSelectedKeys(current);
  const needle = caseInsensitive ? String(key).toLowerCase() : String(key);
  return packFilterKeys(keys.filter(k=>(caseInsensitive ? k.toLowerCase() : k) !== needle));
}

function pruneFilterValue(current, choices, {caseInsensitive = false} = {}){
  const keys = filterSelectedKeys(current);
  if(!keys.length)return 'all';
  const valid = new Map();
  (choices || []).forEach(c=>{
    if(!c || !c.key || c.key === 'all')return;
    valid.set(caseInsensitive ? c.key.toLowerCase() : c.key, c.key);
  });
  const kept = [];
  for(const k of keys){
    const lookup = caseInsensitive ? k.toLowerCase() : k;
    if(valid.has(lookup))kept.push(valid.get(lookup));
  }
  return packFilterKeys(kept);
}

function filterValueSignature(value){
  const keys = filterSelectedKeys(value);
  if(!keys.length)return 'all';
  return keys.slice().sort().join(',');
}

function countActiveFilters(selection){
  if(!selection)return 0;
  let total = 0;
  for(const dim of FILTER_DIMENSIONS)total += filterSelectedKeys(selection[dim]).length;
  return total;
}

// PURE: "all" first, then stable A–Z order, with the none/anywhere bucket last.
// Stable ordering prevents choices from jumping under the user's finger when
// toggling multiple selections in a row.
function orderFilterChoices(choices){
  const rank = choice => choice.key === 'all' ? 0 : choice.key === '__none__' ? 2 : 1;
  return choices.slice().sort((a,b)=>{
    const d = rank(a) - rank(b);
    if(d)return d;
    return String(a.label || '').localeCompare(String(b.label || ''),undefined,{sensitivity:'base',numeric:true});
  });
}

function topicFilterChoices(data){
  const topics = normalizeTopics([...topicOptions(),...data.flatMap(h=>normalizeTopics(h.topics))]);
  const hasNoTopic = data.some(h=>!normalizeTopics(h.topics).length);
  return [{key:'all',label:'all'},...topics.map(topic=>({key:topic,label:topic})),...(hasNoTopic ? [{key:'__none__',label:'no topic'}] : [])];
}

function matchesTopicFilter(h,topic){
  const keys = filterSelectedKeys(topic);
  if(!keys.length)return true;
  const topics = normalizeTopics(h.topics);
  return keys.some(key=>{
    if(key === '__none__')return !topics.length;
    const low = key.toLowerCase();
    return topics.some(item=>item.toLowerCase() === low);
  });
}

function locationFilterChoices(data,{treatAnywhere = false} = {}){
  const registry = locationOptions();
  const idsFor = h=>typeof habitDisplayLocationIds === 'function'
    ? habitDisplayLocationIds(h,registry)
    : normalizeLocationIds(h.locationIds,registry);
  const used = new Set(data.flatMap(idsFor));
  const locs = registry.filter(loc=>used.has(loc.id));
  const hasNone = data.some(h=>(treatAnywhere && h.anywhereAllowed) || (!idsFor(h).length && !(Array.isArray(h.locationTypes) && h.locationTypes.length)));
  const categoryItems = [];
  if(typeof locationCategoryChoices === 'function'){
    const usedTypes = new Set(data.flatMap(h=>Array.isArray(h.locationTypes) ? h.locationTypes : []));
    const cats = locationCategoryChoices(locs, [...usedTypes]);
    for(const cat of cats){
      if(cat.count >= 2 || usedTypes.has(cat.key)){
        categoryItems.push({key:`type:${cat.key}`, label:`${cat.emoji} ${cat.label}`});
      }
    }
  }
  return [
    {key:'all',label:'all places'},
    ...locs.map(loc=>({key:loc.id,label:loc.name})),
    ...categoryItems,
    ...(hasNone ? [{key:'__none__',label:'anywhere'}] : [])
  ];
}

function matchesLocationFilter(h,id,{treatAnywhere = false} = {}){
  const keys = filterSelectedKeys(id);
  if(!keys.length)return true;
  const registry = typeof locationOptions === 'function' ? locationOptions() : null;
  const ids = typeof habitDisplayLocationIds === 'function'
    ? habitDisplayLocationIds(h, registry)
    : normalizeLocationIds(h.locationIds, registry);
  const types = typeof normalizeLocationTypes === 'function' ? normalizeLocationTypes(h.locationTypes) : [];
  return keys.some(key=>{
    if(key === '__none__')return (treatAnywhere && Boolean(h.anywhereAllowed)) || (!ids.length && !types.length);
    if(key.startsWith('type:')){
      const typeKey = key.slice(5);
      if(types.includes(typeKey))return true;
      if(Array.isArray(registry) && typeof locationMatchesTypeKey === 'function'){
        return ids.some(locId=>{
          const loc = registry.find(l=>l.id === locId);
          return loc && locationMatchesTypeKey(loc, typeKey);
        });
      }
      return false;
    }
    return ids.includes(key);
  });
}

function homeLocationChoices(data){
  return locationFilterChoices(data,{treatAnywhere:true});
}

function matchesHomeLocation(h,id){
  return matchesLocationFilter(h,id,{treatAnywhere:true});
}

// Multi-select within each group (OR), intersection across groups (AND).
// Day counts match the cards: 0 is today, 1 is tomorrow. "Today or tomorrow"
// and "Next 7 days" use that count for a task due date, an event, a plan-by
// date, and days left in a habit rhythm.
const FILTER_DATED_SOON_DAYS = 7;
const FILTER_RHYTHM_SOON_DAYS = 3;
const FILTER_TODAY_OR_TOMORROW_DAYS = 1;
const FILTER_WHEN_CHOICES = [
  {key:'overdue', label:'Overdue', icon:'ti-alert-circle', title:'Past a due date, or a habit that is behind its rhythm'},
  {key:'today', label:'Due today', icon:'ti-calendar-event', title:'Due or scheduled today'},
  {key:'soon48', label:'Today or tomorrow', icon:'ti-calendar-time', title:'Due today or tomorrow'},
  {key:'soon7', label:'Next 7 days', icon:'ti-calendar-stats', title:'Due within 7 days'},
  {key:'overdue7', label:'7+ days overdue', icon:'ti-alert-triangle', title:'Behind by 7 days or more'},
  {key:'overdue30', label:'30+ days overdue', icon:'ti-calendar-exclamation', title:'Behind by 30 days or more'},
  {key:'soon', label:'Coming up', icon:'ti-calendar-week', title:'Due in the next few days'},
  {key:'later', label:'Not due yet', icon:'ti-calendar-off', title:'On track, someday, or no deadline'},
  {key:'undated', label:'No deadline', icon:'ti-calendar-question', title:'Tasks without a due date, optional habits, or stop items'}
];
const FILTER_TYPE_CHOICES = [
  {key:'habit', label:'Habit', icon:'ti-heart'},
  {key:'limit', label:'Limit', icon:'ti-trending-down'},
  {key:'stop', label:'Stop', icon:'ti-flame-off'},
  {key:'task', label:'Task', icon:'ti-checkbox'},
  {key:'event', label:'Event', icon:'ti-calendar-time'}
];
const FILTER_PRIORITY_CHOICES = [
  {key:'p0', label:'P0 · Critical', icon:'ti-flag-filled', title:'Critical priority (P0)'},
  {key:'p1', label:'P1 · High', icon:'ti-flag-filled', title:'High priority (P1)'},
  {key:'p2', label:'P2 · Normal', icon:'ti-flag', title:'Normal priority (P2)'},
  {key:'p3', label:'P3 · Flexible', icon:'ti-flag', title:'Flexible priority (P3)'},
  {key:'p4', label:'P4 · Low', icon:'ti-flag', title:'Low priority (P4)'},
  {key:'p5', label:'P5 · Someday', icon:'ti-hourglass', title:'Someday priority (P5)'}
];
const FILTER_DURATION_CHOICES = [
  {key:'quick', label:'Quick (≤15m)', icon:'ti-bolt', title:'15 minutes or less'},
  {key:'short', label:'Short (16–30m)', icon:'ti-clock-hour-2', title:'16 to 30 minutes'},
  {key:'medium', label:'Medium (31–60m)', icon:'ti-clock-hour-4', title:'31 to 60 minutes'},
  {key:'long', label:'Long (60m+)', icon:'ti-hourglass-high', title:'Over an hour'}
];
const FILTER_TRAIT_CHOICES = [
  {key:'pinned', label:'Pinned', icon:'ti-pin', title:'Pinned to the top of Home'},
  {key:'timed', label:'Fixed time', icon:'ti-clock-check', title:'Scheduled at a specific time'},
  {key:'breakable', label:'Splittable', icon:'ti-scissors', title:'Can be split across sessions'},
  {key:'opportunity', label:'Optional', icon:'ti-sparkles', title:'Do whenever the opportunity comes up'},
  {key:'windowed', label:'Day/time rules', icon:'ti-calendar-cog', title:'Restricted to specific days or time windows'},
  {key:'linked', label:'Has links', icon:'ti-link', title:'Has attached links or shortcuts'},
  {key:'weather', label:'Weather rule', icon:'ti-cloud-rain', title:'Uses a custom weather rule'},
  {key:'snoozed', label:'Snoozed', icon:'ti-zzz', title:'Currently snoozed'}
];
const FILTER_WHEN_RANK = {overdue:0, today:1, soon:2, later:3};
const FILTER_KIND_ICON = {
  when:'ti-calendar', type:'ti-layout-grid', priority:'ti-flag', location:'ti-map-pin', topic:'ti-tag',
  duration:'ti-clock', trait:'ti-sparkles'
};
const FILTER_GROUP_LABEL_ID = {
  when:'when', type:'type', priority:'priority', location:'places', topic:'topics',
  duration:'duration', trait:'details'
};
const _filterSheetQueries = {'home-filter':'', 'calendar-filter':''};

function filterSheetQuery(prefix){
  return String(_filterSheetQueries[prefix] || '');
}

function setFilterSheetQuery(prefix, value){
  _filterSheetQueries[prefix] = String(value || '');
}

function clearHomeFilters(){
  homeTopicFilter = 'all';
  homeLocationFilter = 'all';
  homeTypeFilter = 'all';
  homeWhenFilter = 'all';
  homePriorityFilter = 'all';
  homeDurationFilter = 'all';
  homeTraitFilter = 'all';
}

function clearOverviewFilters(){
  overviewTopicFilter = 'all';
  overviewLocationFilter = 'all';
  overviewTypeFilter = 'all';
  overviewWhenFilter = 'all';
  overviewPriorityFilter = 'all';
  overviewDurationFilter = 'all';
  overviewTraitFilter = 'all';
}

function sharedFilterValue(kind){
  if(kind === 'topic')return homeTopicFilter;
  if(kind === 'location')return homeLocationFilter;
  if(kind === 'type')return homeTypeFilter;
  if(kind === 'when')return homeWhenFilter;
  if(kind === 'priority')return homePriorityFilter;
  if(kind === 'duration')return homeDurationFilter;
  if(kind === 'trait')return homeTraitFilter;
  return 'all';
}

// SHARED FILTERS: Home and the calendar read one selection. Both variable sets
// stay (per-surface match semantics differ via `treatAnywhere`), but every user
// mutation writes both sides through here so the two surfaces never drift.
function setSharedFilter(kind,value){
  const packed = packFilterKeys(value);
  if(kind === 'topic'){ homeTopicFilter = overviewTopicFilter = packed; return; }
  if(kind === 'location'){ homeLocationFilter = overviewLocationFilter = packed; return; }
  if(kind === 'type'){ homeTypeFilter = overviewTypeFilter = packed; return; }
  if(kind === 'when'){ homeWhenFilter = overviewWhenFilter = packed; return; }
  if(kind === 'priority'){ homePriorityFilter = overviewPriorityFilter = packed; return; }
  if(kind === 'duration'){ homeDurationFilter = overviewDurationFilter = packed; return; }
  if(kind === 'trait'){ homeTraitFilter = overviewTraitFilter = packed; }
}

function toggleSharedFilter(kind,key){
  const ci = kind === 'topic';
  setSharedFilter(kind, toggleFilterValue(sharedFilterValue(kind), key, {caseInsensitive:ci}));
}

function removeSharedFilter(kind,key){
  const ci = kind === 'topic';
  setSharedFilter(kind, removeFilterValue(sharedFilterValue(kind), key, {caseInsensitive:ci}));
}

// Either surface's reset clears the shared selection.
function clearSharedFilters(){
  clearHomeFilters();
  clearOverviewFilters();
}
// Cross-surface refresh for shared filter edits. Handlers re-render their own
// surface; this refreshes the other one. `changed` names the surface the edit
// came from ('both' when the caller renders neither, e.g. the week view).
function syncSharedFilterSurfaces(changed){
  if(changed !== 'home'){
    if(typeof applyHomeFilterChange === 'function')applyHomeFilterChange();
  }
  if(changed !== 'calendar'){
    dayLogsKey = null;
    // The calendar rebuilds from the shared state whenever it opens, so a full
    // render only pays off while it is actually on screen (wide panes, or the
    // phone calendar sheet is open).
    const paneVisible = document.querySelector('.pane-overview')?.getBoundingClientRect().width > 0;
    const sheetOpen = document.getElementById('overview-sheet')?.classList.contains('open');
    if((paneVisible || sheetOpen) && typeof renderOverview === 'function')renderOverview();
  }
}

function expandPriorityKeys(value){
  const out = [];
  for(const key of filterSelectedKeys(value)){
    if(FILTER_PRIORITY_LEGACY[key])out.push(...FILTER_PRIORITY_LEGACY[key]);
    else if(/^[0-5]$/.test(key))out.push(`p${key}`);
    else out.push(key);
  }
  return out;
}

function settleFixedFilter(current, catalog, {expandLegacyPriority = false} = {}){
  const keys = expandLegacyPriority ? expandPriorityKeys(current) : filterSelectedKeys(current);
  if(!keys.length)return 'all';
  const allowed = new Set(catalog.map(row=>row.key));
  return packFilterKeys(keys.filter(key=>allowed.has(key)));
}

function itemFilterKind(h){
  if(!h)return 'habit';
  if(typeof isEventItem === 'function' && isEventItem(h))return 'event';
  if(h.type === 'task')return 'task';
  if(h.type === 'reduce')return 'limit';
  if(h.type === 'zero')return 'stop';
  return 'habit';
}

function datedTiming(ts, soonDays){
  const left = typeof daysUntil === 'function' ? daysUntil(ts) : null;
  if(left == null)return {status:'later', days:0};
  if(left < 0)return {status:'overdue', days:-left};
  if(left === 0)return {status:'today', days:0};
  if(left <= soonDays)return {status:'soon', days:0};
  return {status:'later', days:0};
}

function datedFilterStatus(ts, soonDays){
  return datedTiming(ts, soonDays).status;
}

function rhythmTiming(h){
  if(!h || h.type !== 'keepup' || (typeof isOpportunityHabit === 'function' && isOpportunityHabit(h)))return null;
  const age = typeof daysSince === 'function' ? daysSince(h.lastLog) : null;
  if(age == null || age < 0)return null;
  const target = cueDayBoundary(typeof effectiveTarget === 'function' ? effectiveTarget(h) : h.target);
  const remaining = target - age;
  if(remaining < 0)return {status:'overdue', days:-remaining};
  if(remaining === 0)return {status:'today', days:0};
  if(remaining <= FILTER_RHYTHM_SOON_DAYS)return {status:'soon', days:0};
  return {status:'later', days:0};
}

function rhythmFilterStatus(h){
  const timing = rhythmTiming(h);
  return timing ? timing.status : null;
}

function planByTiming(h){
  if(!h || (h.type !== 'keepup' && h.type !== 'reduce'))return null;
  if(typeof isOpportunityHabit === 'function' && isOpportunityHabit(h))return null;
  const planBy = typeof habitPlanByDate === 'function' ? habitPlanByDate(h) : h.planByDate;
  if(planBy == null)return null;
  return datedTiming(planBy, FILTER_DATED_SOON_DAYS);
}

function planByFilterStatus(h){
  const timing = planByTiming(h);
  return timing ? timing.status : null;
}

// Calendar days until the next occurrence. Null once it is in the past — a
// meeting that already happened is history, unlike a task waiting to be caught
// up — or when a repeat has nothing left inside the dated horizon.
function eventLeadDays(h){
  if(!h)return null;
  if(h.type === 'task' && typeof isTaskDone === 'function' && isTaskDone(h))return null;
  if(typeof isLocalAppointment === 'function' && isLocalAppointment(h) && typeof appointmentOccurrence === 'function' && h.appointment){
    if(h.appointment.repeat === 'once'){
      const occ = appointmentOccurrence(h, h.appointment.startDate);
      if(!occ)return null;
      const left = typeof daysUntil === 'function' ? daysUntil(occ.start) : null;
      return left == null || left < 0 ? null : left;
    }
    const start = dayStart(Date.now());
    for(let i = 0; i <= FILTER_DATED_SOON_DAYS; i++){
      const occ = appointmentOccurrence(h, dateKey(offsetCalendarDay(start, i)));
      if(!occ)continue;
      if(i === 0 && occ.end <= Date.now())continue;
      return i;
    }
    return null;
  }
  if(h.eventTime == null)return null;
  const left = typeof daysUntil === 'function' ? daysUntil(h.eventTime) : null;
  return left == null || left < 0 ? null : left;
}

function eventFilterStatus(h){
  const lead = eventLeadDays(h);
  if(lead == null || lead > FILTER_DATED_SOON_DAYS)return 'later';
  return lead === 0 ? 'today' : 'soon';
}

function earlierWhen(a, b){
  if(!a)return b;
  if(!b)return a;
  return FILTER_WHEN_RANK[a] <= FILTER_WHEN_RANK[b] ? a : b;
}

// PURE: overdue / due today / coming up / not due yet. Mirrors card copy.
function itemFilterStatus(h){
  if(!h)return 'later';
  if(typeof isEventItem === 'function' && isEventItem(h))return eventFilterStatus(h);
  if(h.type === 'task'){
    if(typeof isTaskDone === 'function' && isTaskDone(h))return 'later';
    const when = typeof taskWhen === 'function' ? taskWhen(h) : (h.eventTime != null ? h.eventTime : h.dueDate);
    if(when == null)return 'later';
    return datedFilterStatus(when, FILTER_DATED_SOON_DAYS);
  }
  if(h.type === 'zero')return 'later';
  if(h.type === 'reduce')return planByFilterStatus(h) || 'later';
  return earlierWhen(rhythmFilterStatus(h), planByFilterStatus(h)) || 'later';
}

// Days behind the further of a habit rhythm and a plan-by date. Zero when the
// item is not overdue. A week and a month are the longer Overdue choices.
function itemOverdueDays(h){
  if(!h || (typeof isEventItem === 'function' && isEventItem(h)))return 0;
  if(h.type === 'task'){
    if(typeof isTaskDone === 'function' && isTaskDone(h))return 0;
    const when = typeof taskWhen === 'function' ? taskWhen(h) : (h.eventTime != null ? h.eventTime : h.dueDate);
    return when == null ? 0 : datedTiming(when, FILTER_DATED_SOON_DAYS).days;
  }
  if(h.type === 'zero')return 0;
  const plan = planByTiming(h);
  if(h.type === 'reduce')return plan ? plan.days : 0;
  const rhythm = rhythmTiming(h);
  return Math.max(rhythm ? rhythm.days : 0, plan ? plan.days : 0);
}

function filterChoiceIsOverdue(key){
  return key === 'overdue' || key === 'overdue7' || key === 'overdue30';
}

// Calendar days until this is due. 0 is today, 1 is tomorrow. Null when it is
// overdue, someday, or has no due day. A habit uses the sooner of its rhythm
// and its plan-by date.
function rhythmRemainingDays(h){
  if(!h || h.type !== 'keepup' || (typeof isOpportunityHabit === 'function' && isOpportunityHabit(h)))return null;
  const age = typeof daysSince === 'function' ? daysSince(h.lastLog) : null;
  if(age == null || age < 0)return null;
  const target = cueDayBoundary(typeof effectiveTarget === 'function' ? effectiveTarget(h) : h.target);
  return target - age;
}

function planByLeadDays(h){
  if(!h || (h.type !== 'keepup' && h.type !== 'reduce'))return null;
  if(typeof isOpportunityHabit === 'function' && isOpportunityHabit(h))return null;
  const planBy = typeof habitPlanByDate === 'function' ? habitPlanByDate(h) : h.planByDate;
  if(planBy == null)return null;
  return typeof daysUntil === 'function' ? daysUntil(planBy) : null;
}

function itemDueInDays(h){
  if(!h)return null;
  if(typeof isEventItem === 'function' && isEventItem(h))return eventLeadDays(h);
  if(h.type === 'task'){
    if(typeof isTaskDone === 'function' && isTaskDone(h))return null;
    const when = typeof taskWhen === 'function' ? taskWhen(h) : (h.eventTime != null ? h.eventTime : h.dueDate);
    if(when == null)return null;
    const left = typeof daysUntil === 'function' ? daysUntil(when) : null;
    return left == null || left < 0 ? null : left;
  }
  if(h.type === 'zero')return null;
  if(h.type === 'reduce'){
    const plan = planByLeadDays(h);
    return plan == null || plan < 0 ? null : plan;
  }
  const rhythm = rhythmRemainingDays(h);
  if(rhythm != null && rhythm < 0)return null;
  const plan = planByLeadDays(h);
  if(plan != null && plan < 0)return null;
  const leads = [];
  if(rhythm != null)leads.push(rhythm);
  if(plan != null)leads.push(plan);
  return leads.length ? Math.min(...leads) : null;
}

function matchesDueWithin(h, days){
  const due = itemDueInDays(h);
  return due != null && due <= days;
}

function itemFilterPriority(h){
  const rank = typeof effectivePriority === 'function' ? effectivePriority(h) : 2;
  const clamped = typeof clampPriority === 'function' ? clampPriority(rank) : Math.max(0, Math.min(5, Number(rank) || 2));
  return `p${clamped}`;
}

function itemFilterDuration(h){
  if(!h || h.type === 'zero')return null;
  const dur = Number(h.durationMinutes);
  if(!Number.isFinite(dur) || dur <= 0)return null;
  if(dur <= 15)return 'quick';
  if(dur <= 30)return 'short';
  if(dur <= 60)return 'medium';
  return 'long';
}

function itemHasDayOrTimeRules(h){
  if(!h)return false;
  if(Array.isArray(h.allowedWeekdays) && h.allowedWeekdays.length > 0 && h.allowedWeekdays.length < 7)return true;
  if(Array.isArray(h.allowedMonthDays) && h.allowedMonthDays.length > 0)return true;
  if(h.allowedTimeStart != null || h.allowedTimeEnd != null)return true;
  if(h.allowedTimeStartAnchor || h.allowedTimeEndAnchor)return true;
  return false;
}

function itemMatchesTrait(h, key){
  if(!h || !key)return false;
  if(key === 'pinned')return Boolean(h.pinned);
  if(key === 'timed'){
    return (typeof isFixedAppointment === 'function' && isFixedAppointment(h))
      || (typeof isTimedTask === 'function' && isTimedTask(h));
  }
  if(key === 'breakable')return Boolean(h.breakable);
  if(key === 'opportunity')return typeof isOpportunityHabit === 'function' && isOpportunityHabit(h);
  if(key === 'windowed')return itemHasDayOrTimeRules(h);
  if(key === 'linked')return Array.isArray(h.links) && h.links.length > 0;
  if(key === 'weather')return h.weatherProfileMode === 'profile' || Boolean(h.weatherProfileId);
  if(key === 'snoozed')return typeof habitIsSnoozed === 'function' ? habitIsSnoozed(h) : Boolean(h.snoozedUntil && Date.now() < h.snoozedUntil);
  return false;
}

function matchesTypeFilter(h, value){
  const keys = filterSelectedKeys(value);
  if(!keys.length)return true;
  const kind = itemFilterKind(h);
  return keys.includes(kind);
}

function matchesWhenSingle(h, key){
  if(key === 'overdue7')return itemOverdueDays(h) >= 7;
  if(key === 'overdue30')return itemOverdueDays(h) >= 30;
  if(key === 'soon48')return matchesDueWithin(h, FILTER_TODAY_OR_TOMORROW_DAYS);
  if(key === 'soon7')return matchesDueWithin(h, FILTER_DATED_SOON_DAYS);
  if(key === 'undated')return itemDueInDays(h) == null && itemOverdueDays(h) === 0;
  return itemFilterStatus(h) === key;
}

function matchesWhenFilter(h, value){
  const keys = filterSelectedKeys(value);
  if(!keys.length)return true;
  return keys.some(key=>matchesWhenSingle(h, key));
}

function matchesPriorityFilter(h, value){
  const keys = expandPriorityKeys(value);
  if(!keys.length)return true;
  const prio = itemFilterPriority(h);
  return keys.includes(prio);
}

function matchesDurationFilter(h, value){
  const keys = filterSelectedKeys(value);
  if(!keys.length)return true;
  const bucket = itemFilterDuration(h);
  return bucket != null && keys.includes(bucket);
}

function matchesTraitFilter(h, value){
  const keys = filterSelectedKeys(value);
  if(!keys.length)return true;
  return keys.some(key=>itemMatchesTrait(h, key));
}

function matchesFilterSelection(h, sel){
  if(!sel)return true;
  const topic = sel.topic || 'all';
  const location = sel.location || 'all';
  const topicOk = sel.treatAnywhere ? matchesHomeTopic(h, topic) : matchesTopicFilter(h, topic);
  const locationOk = sel.treatAnywhere ? matchesHomeLocation(h, location) : matchesLocationFilter(h, location);
  return topicOk
    && locationOk
    && matchesTypeFilter(h, sel.type)
    && matchesWhenFilter(h, sel.when)
    && matchesPriorityFilter(h, sel.priority)
    && matchesDurationFilter(h, sel.duration)
    && matchesTraitFilter(h, sel.trait);
}

function homeFilterSelection(){
  return {
    topic: packFilterKeys(homeTopicFilter),
    location: packFilterKeys(homeLocationFilter),
    type: settleFixedFilter(homeTypeFilter, FILTER_TYPE_CHOICES),
    when: settleFixedFilter(homeWhenFilter, FILTER_WHEN_CHOICES),
    priority: settleFixedFilter(homePriorityFilter, FILTER_PRIORITY_CHOICES, {expandLegacyPriority:true}),
    duration: settleFixedFilter(homeDurationFilter, FILTER_DURATION_CHOICES),
    trait: settleFixedFilter(homeTraitFilter, FILTER_TRAIT_CHOICES),
    treatAnywhere: true
  };
}

function overviewFilterSelection(){
  return {
    topic: packFilterKeys(overviewTopicFilter),
    location: packFilterKeys(overviewLocationFilter),
    type: settleFixedFilter(overviewTypeFilter, FILTER_TYPE_CHOICES),
    when: settleFixedFilter(overviewWhenFilter, FILTER_WHEN_CHOICES),
    priority: settleFixedFilter(overviewPriorityFilter, FILTER_PRIORITY_CHOICES, {expandLegacyPriority:true}),
    duration: settleFixedFilter(overviewDurationFilter, FILTER_DURATION_CHOICES),
    trait: settleFixedFilter(overviewTraitFilter, FILTER_TRAIT_CHOICES),
    treatAnywhere: false
  };
}

function syncHomeFilterSelection(selection){
  homeTypeFilter = selection.type;
  homeWhenFilter = selection.when;
  homePriorityFilter = selection.priority;
  homeDurationFilter = selection.duration;
  homeTraitFilter = selection.trait;
}

function syncOverviewFilterSelection(selection){
  overviewTypeFilter = selection.type;
  overviewWhenFilter = selection.when;
  overviewPriorityFilter = selection.priority;
  overviewDurationFilter = selection.duration;
  overviewTraitFilter = selection.trait;
}

function matchesHomeFilters(h){
  return matchesFilterSelection(h, homeFilterSelection());
}

function collectFilterPresence(items){
  const types = new Set();
  const whens = new Set();
  const priorities = new Set();
  const durations = new Set();
  const traits = new Set();
  let underWeek = false;
  let weekOrMore = false;
  let underMonth = false;
  let monthOrMore = false;
  let within48 = false;
  let beyond48 = false;
  let within7 = false;
  let beyond7 = false;
  let hasUndated = false;
  let hasDated = false;
  (items || []).forEach(h=>{
    if(!h)return;
    types.add(itemFilterKind(h));
    whens.add(itemFilterStatus(h));
    const late = itemOverdueDays(h);
    if(late >= 7)weekOrMore = true;
    else underWeek = true;
    if(late >= 30)monthOrMore = true;
    else underMonth = true;
    const due = itemDueInDays(h);
    if(due != null && due <= FILTER_TODAY_OR_TOMORROW_DAYS)within48 = true;
    else beyond48 = true;
    if(due != null && due <= FILTER_DATED_SOON_DAYS)within7 = true;
    else beyond7 = true;
    if(due == null && late === 0)hasUndated = true;
    else hasDated = true;
    priorities.add(itemFilterPriority(h));
    const dur = itemFilterDuration(h);
    if(dur)durations.add(dur);
    for(const row of FILTER_TRAIT_CHOICES){
      if(itemMatchesTrait(h, row.key))traits.add(row.key);
    }
  });
  // A longer range is its own choice only when it separates some items from
  // the rest. Otherwise it would repeat Overdue, or select everything.
  if(weekOrMore && underWeek)whens.add('overdue7');
  if(monthOrMore && underMonth)whens.add('overdue30');
  if(within48 && beyond48)whens.add('soon48');
  if(within7 && beyond7)whens.add('soon7');
  if(hasUndated && hasDated)whens.add('undated');
  return {types, whens, priorities, durations, traits};
}

function fixedFilterChoices(catalog, present, allLabel, selected, {showAllOptions = false, minPresent = 2, hasItems = false} = {}){
  const selectedKeys = new Set(filterSelectedKeys(selected));
  if(showAllOptions){
    if(!hasItems && !selectedKeys.size)return [];
    return [{key:'all', label:allLabel}, ...catalog];
  }
  if(present.size < minPresent && !selectedKeys.size)return [];
  const rows = catalog.filter(row=>present.has(row.key) || selectedKeys.has(row.key));
  if(!rows.length)return [];
  return [{key:'all', label:allLabel}, ...rows];
}

function filterChoiceLabel(choice, kind){
  if(choice.key === 'all' && kind === 'location')return 'All places';
  if(choice.key === 'all' && kind === 'topic')return 'All topics';
  return choice.label;
}

function filterOptionCount(items, selection, dimension, key){
  const next = Object.assign({}, selection, {[dimension]: key});
  return (items || []).filter(h=>matchesFilterSelection(h, next)).length;
}

function filterChoiceSearchText(choice, kind, groupTitle){
  return `${filterChoiceLabel(choice, kind)} ${choice.title || ''} ${choice.key || ''} ${groupTitle || ''}`.toLowerCase();
}

function filterChoiceMatchesQuery(choice, kind, groupTitle, query){
  if(!query)return true;
  return filterChoiceSearchText(choice, kind, groupTitle).includes(query);
}

function filterGroupHtml({prefix, attrPrefix, kind, title, hint, choices, selected, items, selection}){
  if(!choices || choices.length < 2)return '';
  const ci = kind === 'topic';
  const selectedKeys = filterSelectedKeys(selected);
  const options = choices.map(choice=>{
    const on = choice.key === 'all'
      ? selectedKeys.length === 0
      : filterHasKey(selected, choice.key, {caseInsensitive:ci});
    const count = filterOptionCount(items, selection, kind, choice.key);
    const icon = choice.key === 'all' ? (FILTER_KIND_ICON[kind] || 'ti-point') : (choice.icon || FILTER_KIND_ICON[kind] || 'ti-point');
    const label = filterChoiceLabel(choice, kind);
    const titleAttr = choice.title ? ` title="${escapeHtml(choice.title)}"` : '';
    const prioCls = kind === 'priority' && choice.key !== 'all' ? ` is-${choice.key}` : '';
    const zeroCls = choice.key !== 'all' && count === 0 && !on ? ' is-zero' : '';
    const extra = `${choice.key === 'all' ? ' is-all' : ''}${filterChoiceIsOverdue(choice.key) ? ' is-overdue' : ''}${prioCls}${zeroCls}`;
    const searchAttr = choice.key === 'all' ? '' : ` data-filter-search="${escapeHtml(filterChoiceSearchText(choice, kind, title))}"`;
    return `<button type="button" class="home-filter-option ${kind}${extra}${on ? ' on' : ''}" data-${attrPrefix}-${kind}="${escapeHtml(choice.key)}" aria-pressed="${on}"${titleAttr}${searchAttr}>
      <i class="ti ${icon} home-filter-option-icon" aria-hidden="true"></i>
      <span><b>${escapeHtml(label)}</b><small>${count} ${count === 1 ? 'item' : 'items'}</small></span>
      <span class="home-filter-check-box" aria-hidden="true"><i class="ti ti-check home-filter-check"></i></span>
    </button>`;
  }).join('');
  const aside = selectedKeys.length
    ? `<span class="home-filter-group-active">${selectedKeys.length} selected</span><button type="button" class="home-filter-group-clear" data-clear-${attrPrefix}-group="${kind}">Clear</button>`
    : `<small>${escapeHtml(hint || `${Math.max(0, choices.length - 1)} options`)}</small>`;
  const labelId = `${prefix}-${FILTER_GROUP_LABEL_ID[kind] || kind}-label`;
  return `<section class="home-filter-group" aria-labelledby="${labelId}">
    <div class="home-filter-group-head"><span id="${labelId}">${escapeHtml(title)}</span><div class="home-filter-group-meta">${aside}</div></div>
    <div class="home-filter-option-grid">${options}</div>
  </section>`;
}

function filterActiveChipHtml({chipClass, label, icon, clearAttr, clearVal, baseClass = 'home-active-filter'}){
  return `<button type="button" class="${baseClass} ${chipClass}" ${clearAttr}="${escapeHtml(clearVal || '1')}" aria-label="clear ${escapeHtml(label)} filter"><i class="ti ${icon}" aria-hidden="true"></i><span>${escapeHtml(label)}</span><i class="ti ti-x" aria-hidden="true"></i></button>`;
}

function libraryFilterView({prefix, attrPrefix, items, selection, topicChoices, locationChoices, searchQuery = ''}){
  const list = items || [];
  const hasItems = list.length > 0;
  const presence = collectFilterPresence(list);
  const whenChoices = fixedFilterChoices(FILTER_WHEN_CHOICES, presence.whens, 'Any time', selection.when, {hasItems});
  const typeChoices = fixedFilterChoices(FILTER_TYPE_CHOICES, presence.types, 'All types', selection.type, {showAllOptions:true, hasItems});
  const priorityChoices = fixedFilterChoices(FILTER_PRIORITY_CHOICES, presence.priorities, 'Any priority', selection.priority, {showAllOptions:true, hasItems});
  const durationChoices = fixedFilterChoices(FILTER_DURATION_CHOICES, presence.durations, 'Any length', selection.duration, {hasItems});
  const traitChoices = fixedFilterChoices(FILTER_TRAIT_CHOICES, presence.traits, 'Any details', selection.trait, {minPresent:1, hasItems});
  const groups = [
    {kind:'when', title:'When', hint:'overdue, today, coming up, or no deadline', choices:whenChoices, chip:'when-filter', icon:'ti-alert-circle'},
    {kind:'type', title:'Type', hint:'select one or more types', choices:typeChoices, chip:'type-filter', icon:'ti-heart'},
    {kind:'priority', title:'Priority', hint:'P0 critical through P5 someday', choices:priorityChoices, chip:'priority-filter', icon:'ti-flag'},
    {kind:'location', title:'Place', hint:'select one or more places', choices:locationChoices, chip:'location-filter', icon:'ti-map-pin'},
    {kind:'topic', title:'Topic', hint:'select one or more topics', choices:topicChoices, chip:'topic-active', icon:'ti-tag'},
    {kind:'duration', title:'Length', hint:'session duration', choices:durationChoices, chip:'duration-filter', icon:'ti-clock'},
    {kind:'trait', title:'Details', hint:'pinned, fixed time, splittable, and more', choices:traitChoices, chip:'trait-filter', icon:'ti-sparkles'}
  ];
  const chips = [];
  const sheetChips = [];
  groups.forEach(group=>{
    const keys = filterSelectedKeys(selection[group.kind]);
    if(!keys.length)return;
    const ci = group.kind === 'topic';
    keys.forEach(key=>{
      const choice = (group.choices || []).find(row=>ci ? row.key.toLowerCase() === key.toLowerCase() : row.key === key);
      if(!choice)return;
      const chipClass = group.kind === 'when' && filterChoiceIsOverdue(choice.key) ? 'when-filter is-overdue'
        : group.kind === 'priority' ? `priority-filter is-${choice.key}`
        : group.chip;
      const icon = choice.icon || group.icon;
      const label = filterChoiceLabel(choice, group.kind);
      chips.push(filterActiveChipHtml({
        chipClass,
        label,
        icon,
        clearAttr:`data-clear-${attrPrefix}-${group.kind}`,
        clearVal:choice.key
      }));
      sheetChips.push(filterActiveChipHtml({
        chipClass,
        label,
        icon,
        clearAttr:`data-sheet-clear-${attrPrefix}-${group.kind}`,
        clearVal:choice.key,
        baseClass:'home-filter-sheet-chip'
      }));
    });
  });
  const hasAnyGroup = groups.some(group=>group.choices && group.choices.length >= 2);
  const groupHtmlList = groups.map(group=>filterGroupHtml({
    prefix, attrPrefix, kind:group.kind, title:group.title, hint:group.hint,
    choices:group.choices, selected:selection[group.kind] || 'all', items:list, selection
  })).filter(Boolean);
  const groupsHtml = groupHtmlList.join('');
  const matchedCount = list.filter(h=>matchesFilterSelection(h, selection)).length;
  const clearAllHtml = chips.length >= 3
    ? `<button type="button" class="home-clear-all-filters" data-clear-${attrPrefix}-all="1">Clear all</button>`
    : '';
  return {
    groupsHtml,
    chipsHtml:chips.join('') + clearAllHtml,
    sheetChipsHtml:sheetChips.join(''),
    activeCount:chips.length,
    matchedCount,
    totalCount:list.length,
    hasAnyGroup
  };
}

// Cache mounted filter-sheet group/option nodes so searching detaches only
// non-matching buttons and reattaches them on backspace/clear with zero
// innerHTML, zero load(), and zero Home/Calendar rebuilds.
const _filterSheetDomCache = new WeakMap();

function captureFilterSheetDomCache(groups){
  if(!groups)return null;
  const sections = [...groups.querySelectorAll(':scope > .home-filter-group')].map(section=>{
    const grid = section.querySelector('.home-filter-option-grid');
    const options = grid ? [...grid.children] : [];
    return {section,grid,options};
  });
  const entry = {sections,empty:null};
  _filterSheetDomCache.set(groups,entry);
  return entry;
}

function applyFilterSheetQuery(prefix, value = filterSheetQuery(prefix)){
  const rawQuery = String(value || '').trim();
  const query = rawQuery.toLowerCase();
  const searchInput = $(`${prefix}-search`);
  const searchClear = $(`${prefix}-search-clear`);
  if(searchInput && searchInput.value !== String(value || ''))searchInput.value = String(value || '');
  if(searchClear)searchClear.hidden = !rawQuery;
  const groups = $(`${prefix}-groups`);
  if(!groups)return;
  const cache = _filterSheetDomCache.get(groups) || captureFilterSheetDomCache(groups);
  if(!cache)return;
  const mountedSections = [];
  for(const {section,grid,options} of cache.sections){
    if(!grid)continue;
    const matched = [];
    for(const btn of options){
      const match = !query || (!btn.classList.contains('is-all') && (btn.dataset.filterSearch || '').includes(query));
      if(match)matched.push(btn);
    }
    if(matched.length){
      const wanted = new Set(matched);
      for(const child of Array.from(grid.children)){
        if(!wanted.has(child))child.remove();
      }
      let next = grid.firstElementChild;
      for(const btn of matched){
        if(btn === next)next = next.nextElementSibling;
        else grid.insertBefore(btn,next);
      }
      mountedSections.push(section);
    }
  }
  const wantedSections = new Set(mountedSections);
  for(const child of Array.from(groups.children)){
    if(!wantedSections.has(child))child.remove();
  }
  let nextSec = groups.firstElementChild;
  for(const section of mountedSections){
    if(section === nextSec)nextSec = nextSec.nextElementSibling;
    else groups.insertBefore(section,nextSec);
  }
  if(rawQuery && cache.sections.length > 0 && mountedSections.length === 0){
    if(!cache.empty){
      const empty = document.createElement('div');
      empty.className = 'home-filter-search-empty';
      empty.innerHTML = `<i class="ti ti-search-off" aria-hidden="true"></i><p></p><button type="button" class="btn" data-clear-filter-search="${escapeHtml(prefix)}">Clear search</button>`;
      cache.empty = empty;
    }
    cache.empty.querySelector('p').textContent = `No filter matches “${rawQuery}”`;
    groups.appendChild(cache.empty);
  }
  const jump = $(`${prefix}-jump`);
  if(jump)jump.hidden = cache.sections.length < 3 || Boolean(rawQuery);
}

function syncFilterSheetChrome({prefix, view, surfaceLabel}){
  const groups = $(`${prefix}-groups`);
  const summary = $(`${prefix}-summary`);
  const activeBar = $(`${prefix}-active`);
  const doneBtn = $(`${prefix}-done`);
  const resetBtn = $(`${prefix}-reset`);
  const searchInput = $(`${prefix}-search`);
  const searchClear = $(`${prefix}-search-clear`);
  const query = filterSheetQuery(prefix);
  if(searchInput && searchInput.value !== query)searchInput.value = query;
  if(searchClear)searchClear.hidden = !query.trim();
  if(summary){
    if(view.activeCount){
      summary.textContent = `${view.activeCount} active · ${view.matchedCount} of ${view.totalCount} ${view.totalCount === 1 ? 'item' : 'items'}`;
    }else{
      summary.textContent = `${view.totalCount} ${view.totalCount === 1 ? 'item' : 'items'} available`;
    }
  }
  if(activeBar){
    activeBar.hidden = !view.activeCount;
    activeBar.innerHTML = view.activeCount ? view.sheetChipsHtml : '';
  }
  if(doneBtn){
    if(!view.activeCount){
      doneBtn.textContent = view.totalCount ? `Show all (${view.totalCount})` : 'Show results';
    }else if(view.matchedCount === 0){
      doneBtn.textContent = 'No matching items';
    }else{
      doneBtn.textContent = `Show ${view.matchedCount} ${view.matchedCount === 1 ? 'item' : 'items'}`;
    }
  }
  if(resetBtn){
    resetBtn.disabled = view.activeCount === 0;
    resetBtn.textContent = view.activeCount ? `Reset (${view.activeCount})` : 'Reset';
  }
  if(groups){
    const prevScroll = groups.scrollTop;
    groups.innerHTML = view.groupsHtml;
    captureFilterSheetDomCache(groups);
    groups.scrollTop = prevScroll;
    const jump = $(`${prefix}-jump`);
    if(jump){
      const headings = [...groups.querySelectorAll('.home-filter-group-head > span')];
      jump.hidden = headings.length < 3 || Boolean(query.trim());
      jump.replaceChildren(new Option('Jump to…',''), ...headings.map(el=>new Option(el.textContent,el.id)));
      jump.onchange = ()=>{
        const section = $(jump.value)?.closest('.home-filter-group');
        jump.selectedIndex = 0;
        if(!section)return;
        groups.scrollTop += section.getBoundingClientRect().top - groups.getBoundingClientRect().top;
        section.querySelector('button')?.focus({preventScroll:true});
      };
    }
    applyFilterSheetQuery(prefix, query);
  }
}

// QUICK FILTERS: one-tap selections at the top of the Home filter page.
// Chips show no counts, so opening the page never scans items for them. Saved ones
// are plain selections in settings; their label is derived, so nothing needs naming.
const QUICK_FILTERS = [
  {id:'due', label:'Due now', icon:'ti-target', title:'Overdue or due today', sel:{when:['overdue','today']}},
  {id:'quick', label:'Quick wins', icon:'ti-bolt', title:'Overdue or due today, 15 minutes or less', sel:{when:['overdue','today'],duration:'quick'}},
  {id:'high', label:'High priority', icon:'ti-flag-filled', title:'P0 critical and P1 high', sel:{priority:['p0','p1']}},
  {id:'week', label:'Tasks next 7 days', icon:'ti-calendar-stats', title:'Tasks overdue or due within 7 days', sel:{type:'task',when:['overdue','soon7']}},
  {id:'undated', label:'Undated tasks', icon:'ti-inbox', title:'Tasks with no deadline', sel:{type:'task',when:'undated'}}
];
const QUICK_FILTER_SAVE_MAX = 8;
const QUICK_FILTER_LABEL_ORDER = ['topic','location','type','when','priority','duration','trait'];
const QUICK_FILTER_CATALOGS = {
  type:FILTER_TYPE_CHOICES, when:FILTER_WHEN_CHOICES, priority:FILTER_PRIORITY_CHOICES,
  duration:FILTER_DURATION_CHOICES, trait:FILTER_TRAIT_CHOICES
};
let _quickFilterRows = [];

function savedQuickFilters(){
  const saved = sortSettings?.savedFilters;
  return Array.isArray(saved) ? saved.filter(row=>row && typeof row === 'object').slice(0,QUICK_FILTER_SAVE_MAX) : [];
}

function sameQuickSelection(a,b){
  return FILTER_DIMENSIONS.every(kind=>filterValueSignature(a[kind]) === filterValueSignature(b[kind]));
}

// PURE: a stored selection against today's choices. Null when a topic or place
// it depends on is unavailable, because applying the rest would match too much.
function resolveQuickSelection(sel,catalogs){
  const out = {};
  for(const kind of FILTER_DIMENSIONS){
    out[kind] = pruneFilterValue(sel[kind],catalogs[kind],{caseInsensitive:kind === 'topic'});
    if(filterSelectedKeys(sel[kind]).length && out[kind] === 'all')return null;
  }
  return countActiveFilters(out) ? out : null;
}

function quickSelectionLabel(sel,catalogs){
  return QUICK_FILTER_LABEL_ORDER.map(kind=>filterSelectedKeys(sel[kind])
    .map(key=>(catalogs[kind] || []).find(row=>row.key === key)?.label || key).join(', '))
    .filter(Boolean).join(' · ');
}

function renderQuickFilters({selection,topicChoices,locationChoices,hasItems}){
  const strip = $('home-filter-quick');
  if(!strip)return;
  const catalogs = {...QUICK_FILTER_CATALOGS,topic:topicChoices,location:locationChoices};
  const saved = savedQuickFilters().map((stored,savedIndex)=>{
    const sel = resolveQuickSelection(stored,catalogs);
    if(!sel)return null;
    const label = quickSelectionLabel(sel,catalogs);
    return {id:`saved-${savedIndex}`,label,title:label,icon:'ti-bookmark-filled',sel,savedIndex};
  }).filter(Boolean);
  _quickFilterRows = [...saved,...QUICK_FILTERS];
  const active = _quickFilterRows.find(row=>sameQuickSelection(row.sel,selection));
  strip.hidden = !hasItems;
  const list = $('home-filter-quick-list');
  const left = list.scrollLeft;
  list.innerHTML = _quickFilterRows.map(row=>`<button type="button" class="quick-filter${row === active ? ' on' : ''}" data-quick-filter="${row.id}" aria-pressed="${row === active}" title="${escapeHtml(row.title)}"><i class="ti ${row.icon}" aria-hidden="true"></i><span>${escapeHtml(row.label)}</span></button>`).join('');
  list.scrollLeft = left;
  // One button: save a new combination, or remove the saved one in use.
  const action = $('home-filter-quick-save');
  const remove = active?.savedIndex != null;
  action.hidden = !countActiveFilters(selection) || Boolean(active && !remove);
  action.dataset.savedIndex = remove ? String(active.savedIndex) : '';
  action.setAttribute('aria-label',remove ? 'remove this saved filter' : 'save these filters as a quick filter');
  action.innerHTML = `<i class="ti ${remove ? 'ti-bookmark-minus' : 'ti-bookmark-plus'}" aria-hidden="true"></i><span>${remove ? 'Unsave' : 'Save'}</span>`;
}

// Tapping the quick filter in use clears it; any other replaces the selection.
function toggleQuickFilter(id){
  const row = _quickFilterRows.find(entry=>entry.id === id);
  if(!row)return false;
  const wasOn = sameQuickSelection(row.sel,homeFilterSelection());
  clearSharedFilters();
  if(!wasOn)FILTER_DIMENSIONS.forEach(kind=>setSharedFilter(kind,row.sel[kind]));
  return true;
}

// Saving changes only settings and this page; Home and the plan stay as they are.
function toggleSavedQuickFilter(){
  const saved = savedQuickFilters();
  const index = $('home-filter-quick-save').dataset.savedIndex;
  if(index){
    saved.splice(Number(index),1);
  }else{
    // Saved filters whose topic or place is gone have no chip; free their slot first.
    if(saved.length >= QUICK_FILTER_SAVE_MAX){
      const shown = new Set(_quickFilterRows.map(row=>row.savedIndex));
      const stale = saved.findIndex((_,i)=>!shown.has(i));
      if(stale < 0){
        showToast(`You can save up to ${QUICK_FILTER_SAVE_MAX} filters. Unsave one first.`);
        return;
      }
      saved.splice(stale,1);
    }
    const selection = homeFilterSelection();
    const entry = {};
    FILTER_DIMENSIONS.forEach(kind=>{ if(filterSelectedKeys(selection[kind]).length)entry[kind] = selection[kind]; });
    saved.unshift(entry);
  }
  updateSortSetting({savedFilters:saved},{sync:false,renderNow:false});
  renderHomeTagFilter(load());
  if(!index)$('home-filter-quick-list').scrollLeft = 0;
}

function describeActiveHomeFilters(){
  const parts = [];
  const labelFor = (catalog, value)=>{
    const labels = filterSelectedKeys(value).map(k=>{
      const row = catalog.find(r=>r.key === k);
      return row ? row.label : null;
    }).filter(Boolean);
    if(labels.length)parts.push(labels.join(', '));
  };
  labelFor(FILTER_WHEN_CHOICES, homeWhenFilter);
  labelFor(FILTER_TYPE_CHOICES, homeTypeFilter);
  labelFor(FILTER_PRIORITY_CHOICES, expandPriorityKeys(homePriorityFilter));
  const locLabels = filterSelectedKeys(homeLocationFilter).map(id=>{
    if(id === '__none__')return 'anywhere';
    const loc = typeof locationById === 'function' ? locationById(id) : null;
    return loc ? loc.name : id;
  });
  if(locLabels.length)parts.push(locLabels.join(', '));
  const topicLabels = filterSelectedKeys(homeTopicFilter).map(t=>t === '__none__' ? 'no topic' : t);
  if(topicLabels.length)parts.push(topicLabels.join(', '));
  labelFor(FILTER_DURATION_CHOICES, homeDurationFilter);
  labelFor(FILTER_TRAIT_CHOICES, homeTraitFilter);
  return parts.join(' · ');
}

function takeFilterClick(event, pairs){
  const target = event && event.target;
  if(!target || !target.closest)return false;
  for(const [attr, apply] of pairs){
    const btn = target.closest(`[${attr}]`);
    if(!btn)continue;
    apply(btn.getAttribute(attr) || 'all');
    return true;
  }
  return false;
}

// HYBRID: compact home context bar + the full-page on-demand filter sheet. The bar
// only exposes current presence and active filters, so a large topic/location
// library never turns the top of Home into an endless horizontal chip rail.
// `precomputedIndices` (optional): render() shares its visibleIndices() pass —
// the option counts don't depend on the search query, so don't re-sort for them.
// Reduced filter bar: keep bulk edit reachable when no filter dimensions exist.
function homeBulkEditBarHtml(){
  return `<button type="button" class="home-filter-trigger bulk-edit-trigger" data-open-bulk-edit="1" aria-label="bulk edit items">
    <i class="ti ti-checks" aria-hidden="true"></i>
    <span>Bulk edit</span>
  </button>`;
}

function renderHomeTagFilterEmpty(wrap,groups){
  wrap.innerHTML = '';
  wrap.hidden = true;
  if(groups)groups.innerHTML = '';
}

let _homeTagFilterRenderedKey = '';
let _homeTagFilterRenderedRaw;
function renderHomeTagFilter(data,precomputedIndices = null){
  const wrap = $('home-tag-filter');
  if(!wrap)return;
  const groups = $('home-filter-groups');
  const minimal = typeof isMinimalMode === 'function' ? isMinimalMode() : Boolean(sortSettings?.minimalMode);
  if(minimal){
    _homeTagFilterRenderedKey = '';
    renderHomeTagFilterEmpty(wrap,groups);
    return;
  }
  const registry = locationOptions();
  const selection = homeFilterSelection();
  const query = filterSheetQuery('home-filter');
  const presence = registry.length && typeof locationPresence === 'function' ? locationPresence(registry) : null;
  const anchor = typeof currentLocationId === 'function' ? currentLocationId() : null;
  const rev = typeof plannerDataRevision === 'function' ? plannerDataRevision() : 0;
  let raw;
  try{ raw = localStorage.getItem(KEY); }catch(_){}
  const liveOptIn = Boolean(sortSettings?.locationOptIn);
  const hasLiveCoord = Boolean(typeof currentCoord !== 'undefined' && currentCoord);
  const gpsMatchedId = hasLiveCoord && typeof matchLocationId === 'function'
    ? matchLocationId(currentCoord.lat, currentCoord.lng, registry) : null;
  const nativeBgOn = Boolean(typeof nativeBackgroundLastState !== 'undefined' && nativeBackgroundLastState?.background);
  const cacheKey = JSON.stringify([
    rev,data.length,Math.floor(Date.now() / 60000),selection,sortSettings?.showSnoozed,
    sortSettings?.calendarIgnores,sortSettings?.pinnedLocationId,anchor,
    liveOptIn,hasLiveCoord,gpsMatchedId,nativeBgOn,
    presence && [presence.kind,presence.name,presence.gps,Boolean(presence.pinned),presence.metres != null ? Math.round(presence.metres / 50) : null],
    registry.map(l=>[l.id,l.name,l.placeType]),sortSettings?.topics,sortSettings?.savedFilters
  ]);
  if(raw !== undefined && raw === _homeTagFilterRenderedRaw && cacheKey === _homeTagFilterRenderedKey
    && wrap.childElementCount > 0 && (!groups || groups.childElementCount > 0)){
    applyFilterSheetQuery('home-filter', query);
    return;
  }
  // "Real" usage = at least one habit carries this dimension. Without this
  // gate, the row shows filler like "all places" + "anywhere" even when no
  // habit has any location, which is just visual noise.
  const usedTopicSet = new Set();
  data.forEach(h=>normalizeTopics(h.topics).forEach(t=>usedTopicSet.add(t.toLowerCase())));
  const usedLocSet = new Set(data.flatMap(h=>typeof habitDisplayLocationIds === 'function'
    ? habitDisplayLocationIds(h,registry) : normalizeLocationIds(h.locationIds,registry)));
  const hasTopics = usedTopicSet.size > 0;
  const hasLocs = usedLocSet.size > 0;
  const hasPresence = registry.length > 0 && hasLocs;
  let topicChoices = hasTopics ? homeTopicChoices(data) : [];
  let locChoices = hasLocs ? homeLocationChoices(data) : [];
  // Prune stale place/topic keys so a deleted choice cannot hide everything,
  // while preserving other still-valid multi-select choices.
  const nextTopic = hasTopics ? pruneFilterValue(homeTopicFilter, topicChoices, {caseInsensitive:true}) : 'all';
  if(!filterValuesEqual(nextTopic, homeTopicFilter))setSharedFilter('topic', nextTopic);
  const nextLoc = hasLocs ? pruneFilterValue(homeLocationFilter, locChoices) : 'all';
  if(!filterValuesEqual(nextLoc, homeLocationFilter))setSharedFilter('location', nextLoc);
  if(hasTopics)topicChoices = orderFilterChoices(topicChoices);
  if(hasLocs)locChoices = orderFilterChoices(locChoices);
  const baseIndices = precomputedIndices || visibleIndices(data,sortSettings);
  const items = baseIndices.map(i=>data[i]).filter(Boolean);
  const prunedSelection = homeFilterSelection();
  syncHomeFilterSelection(prunedSelection);
  const view = libraryFilterView({
    prefix:'home-filter', attrPrefix:'home', items, selection:prunedSelection, topicChoices, locationChoices:locChoices,
    searchQuery:query
  });
  if(!view.hasAnyGroup && !hasPresence){
    _homeTagFilterRenderedKey = '';
    if(!items.length){
      renderHomeTagFilterEmpty(wrap,groups);
      return;
    }
    wrap.innerHTML = homeBulkEditBarHtml();
    wrap.hidden = false;
    if(groups)groups.innerHTML = '';
    return;
  }
  wrap.hidden = false;
  let statusHtml = '';
  if(hasPresence && presence){
    const vm = presenceChipViewModel(presence, registry, anchor);
    statusHtml = `<button type="button" class="topic-filter presence-filter ${vm.classes}" data-home-presence="1" aria-haspopup="dialog" aria-controls="presence-picker-sheet" data-gps-state="${vm.gpsState}" title="${escapeHtml(vm.title)}" aria-label="${escapeHtml(vm.ariaLabel)}">
      ${presenceChipIconHtml(vm)}
      <span class="presence-copy"><small>${presenceSourceHtml(vm)}</small><b>${escapeHtml(vm.label)}</b></span>
    </button>`;
  }
  const activeCount = view.activeCount;
  wrap.innerHTML = `
    <div class="home-filter-active" aria-label="current place">
      ${statusHtml}
    </div>
    <div class="home-filter-selections" ${activeCount ? '' : 'hidden'} aria-label="selected filters">
      ${view.chipsHtml}
    </div>
    <button type="button" class="home-filter-trigger${activeCount ? ' has-active' : ''}" data-open-home-filters="1" aria-haspopup="dialog" aria-controls="home-filter-sheet" aria-label="open filters${activeCount ? `, ${activeCount} active` : ''}" title="Filters">
      ${filterGlyphSvg()}
      ${activeCount ? `<b>${activeCount}</b>` : ''}
    </button>`;

  syncFilterSheetChrome({prefix:'home-filter', view, surfaceLabel:'list'});
  renderQuickFilters({selection:prunedSelection, topicChoices, locationChoices:locChoices, hasItems:items.length > 0});
  _homeTagFilterRenderedKey = cacheKey;
  _homeTagFilterRenderedRaw = raw;
}

// RENDER: keep the wide-layout app-bar chrome in step with the shared filter
// state and presence. Phone panes never show the app-bar, so this only paints
// the tablet/desktop controls. Call after any render of the shared state.
function syncAppBarChrome(dataOverride = null){
  const minimal = typeof isMinimalMode === 'function' ? isMinimalMode() : Boolean(sortSettings?.minimalMode);
  const filtersBtn = document.getElementById('app-bar-filters');
  if(filtersBtn){
    const selection = homeFilterSelection();
    const activeCount = countActiveFilters(selection);
    filtersBtn.hidden = minimal;
    filtersBtn.classList.toggle('has-active',activeCount > 0);
    filtersBtn.setAttribute('aria-label',`open filters${activeCount ? `, ${activeCount} active` : ''}`);
    const badge = filtersBtn.querySelector('b');
    if(badge){
      badge.hidden = !activeCount;
      badge.textContent = String(activeCount);
    }
  }
  const placeBtn = document.getElementById('app-bar-place');
  if(!placeBtn)return;
  if(minimal || typeof locationOptions !== 'function' || typeof locationPresence !== 'function'){
    placeBtn.hidden = true;
    return;
  }
  const registry = locationOptions();
  const data = Array.isArray(dataOverride) ? dataOverride : load();
  const usedLocSet = new Set(data.flatMap(h=>typeof habitDisplayLocationIds === 'function'
    ? habitDisplayLocationIds(h,registry) : normalizeLocationIds(h.locationIds,registry)));
  if(!registry.length || !usedLocSet.size){
    placeBtn.hidden = true;
    return;
  }
  const presence = locationPresence(registry);
  const anchor = typeof currentLocationId === 'function' ? currentLocationId() : null;
  const vm = presenceChipViewModel(presence, registry, anchor);
  placeBtn.hidden = false;
  placeBtn.className = `topic-filter presence-filter app-bar-place ${vm.classes}`.trim();
  placeBtn.dataset.gpsState = vm.gpsState;
  placeBtn.title = vm.title;
  placeBtn.setAttribute('aria-label', vm.ariaLabel);
  const icon = document.getElementById('app-bar-place-icon');
  if(icon)icon.outerHTML = presenceChipIconHtml(vm, 'app-bar-place-icon');
  const eyebrow = document.getElementById('app-bar-place-eyebrow');
  if(eyebrow)eyebrow.innerHTML = presenceSourceHtml(vm);
  const name = document.getElementById('app-bar-place-name');
  if(name)name.textContent = vm.label;
}

// PURE: short human distance for the presence chip eyebrow/tooltip.
function presenceFormatDistance(metres){
  const m = Number(metres);
  if(!Number.isFinite(m) || m < 0)return '';
  if(m < 1000)return `${Math.max(10, Math.round(m / 10) * 10)}m`;
  const km = m / 1000;
  return km < 10 ? `${km.toFixed(1)}km` : `${Math.round(km)}km`;
}

// PURE: pick a context-aware Tabler icon for a saved place from its placeType or name.
function presencePlaceIcon(loc, kind){
  const type = String(loc?.placeType || '').toLowerCase();
  const name = String(loc?.name || '').toLowerCase();
  const hint = `${type} ${name}`;
  if(/\b(home|house|apartment|flat|dorm|residence)\b/.test(hint))return 'ti-home';
  if(/\b(work|office|hq|studio|cowork|desk)\b/.test(hint))return 'ti-briefcase';
  if(/\b(gym|fitness|crossfit|climb|yoga|pool|swim|sport|athletic)\b/.test(hint))return 'ti-barbell';
  if(/\b(school|university|college|campus|class|library|academy)\b/.test(hint))return 'ti-school';
  if(/\b(cafe|coffee|bakery|tea|espresso)\b/.test(hint))return 'ti-coffee';
  if(/\b(restaurant|diner|kitchen|food|eat|lunch|bistro)\b/.test(hint))return 'ti-tools-kitchen-2';
  if(/\b(store|shop|market|grocery|supermarket|mall|pharmacy|errand)\b/.test(hint))return 'ti-shopping-cart';
  if(/\b(mosque|masjid|musalla)\b/.test(hint))return 'ti-building-mosque';
  if(/\b(church|chapel|cathedral|temple|synagogue)\b/.test(hint))return 'ti-building';
  if(/\b(hospital|clinic|doctor|dentist|medical|health|physio)\b/.test(hint))return 'ti-stethoscope';
  if(/\b(park|trail|beach|garden|forest|nature|outdoor|lake)\b/.test(hint))return 'ti-trees';
  if(/\b(airport|station|transit|train|bus)\b/.test(hint))return 'ti-plane';
  return kind === 'near' ? 'ti-compass' : 'ti-map-pin-filled';
}

// PURE: build the shared multi-element view model for both the phone topbar
// and wide-layout app-bar presence button.
function presenceChipViewModel(presence, registry, anchor){
  const s = sortSettings || {};
  const liveOptIn = Boolean(s.locationOptIn);
  const coord = typeof currentCoord !== 'undefined' ? currentCoord : null;
  const hasCoord = Boolean(coord);
  const anchorLoc = anchor ? locationById(anchor, registry) : null;
  const activeLoc = (presence?.id ? locationById(presence.id, registry) : null) || anchorLoc;
  let label = 'Set place';
  let kind = presence?.kind || 'away';
  if(presence?.kind === 'at')label = presence.name;
  else if(presence?.kind === 'near')label = `near ${presence.name}`;
  else if(anchorLoc){ label = anchorLoc.name; kind = 'at'; }
  const gpsState = hasCoord ? 'live' : (liveOptIn ? 'searching' : 'off');
  const pinned = Boolean(presence?.pinned);
  const gpsDetectedId = hasCoord && typeof matchLocationId === 'function'
    ? matchLocationId(coord.lat, coord.lng, registry) : null;
  const gpsDetectedLoc = gpsDetectedId ? locationById(gpsDetectedId, registry) : null;
  const pinMismatch = Boolean(pinned && gpsDetectedLoc && gpsDetectedLoc.id !== activeLoc?.id);
  const bgActive = Boolean(typeof nativeBackgroundLastState !== 'undefined' && nativeBackgroundLastState?.background && (liveOptIn || hasCoord));
  const distText = presence?.kind === 'near' && presence.metres != null ? presenceFormatDistance(presence.metres) : '';
  let eyebrow = activeLoc ? 'Last known' : 'Location';
  if(pinned)eyebrow = 'Pinned';
  else if(distText)eyebrow = distText + ' away';
  else if(presence?.gps)eyebrow = 'Live';
  else if(gpsState === 'searching' && !activeLoc)eyebrow = 'Locating…';
  let glyph = 'ti-map-pin-off';
  if(gpsState === 'searching' && !activeLoc)glyph = 'ti-radar-2';
  else if(activeLoc)glyph = presencePlaceIcon(activeLoc, kind);
  else if(hasCoord)glyph = 'ti-navigation';
  const gpsClass = presence?.gps && kind === 'at' ? 'gps-matched' : '';
  const classes = [
    kind,
    gpsClass,
    pinned ? 'is-pinned' : '',
    `gps-${gpsState}`,
    pinMismatch ? 'pin-mismatch' : '',
    bgActive ? 'bg-live' : ''
  ].filter(Boolean).join(' ');
  const gpsSummary = gpsState === 'live'
    ? (bgActive ? 'Live & background location on' : 'Live location on')
    : gpsState === 'searching'
      ? 'Live location searching'
      : 'Live location off';
  const source = pinMismatch ? `Pinned · GPS sees ${gpsDetectedLoc.name}` : eyebrow;
  const ariaLabel = `Change place, ${label}, ${source}, ${gpsSummary}`;
  const title = ariaLabel;
  return {label, kind, eyebrow, glyph, gpsState, pinned, pinMismatch, gpsDetectedLoc, bgActive, classes, title, ariaLabel};
}

function presenceSourceHtml(vm){
  const pinBadge = vm.pinned
    ? `<span class="presence-pin-badge${vm.pinMismatch ? ' is-mismatch' : ''}" aria-hidden="true"><i class="ti ti-pin-filled"></i></span>`
    : '';
  return pinBadge + `<span hidden>${escapeHtml(vm.eyebrow)}</span>`;
}

function presenceChipIconHtml(vm, id = ''){
  const idAttr = id ? ` id="${id}"` : '';
  const bgBadge = vm.bgActive
    ? '<span class="presence-bg-badge" aria-hidden="true"></span>'
    : '';
  return `<span class="presence-icon"${idAttr}><i class="ti ${vm.glyph} presence-glyph" aria-hidden="true"></i>${bgBadge}<i class="presence-signal" aria-hidden="true"></i></span>`;
}

// PURE: build weekday and month-day chips
function selectedWeekdaysFrom(containerId){
  return [...$(containerId).querySelectorAll('.schedule-chip.on')].map(btn=>parseInt(btn.dataset.weekday,10));
}

// PURE: read selected month-day chips
function selectedMonthDaysFrom(containerId){
  return [...$(containerId).querySelectorAll('.monthday-chip.on')].map(btn=>parseInt(btn.dataset.monthday,10));
}

/** PURE: compact summary for selected month days ("any", "1, 15", "1–5, 20"). */
function formatMonthDaySummary(days){
  const sorted = normalizeAllowedMonthDays(days);
  if(!sorted.length)return 'any';
  const parts = [];
  let start = sorted[0];
  let prev = sorted[0];
  for(let i = 1; i <= sorted.length; i++){
    const day = sorted[i];
    if(day === prev + 1){
      prev = day;
      continue;
    }
    parts.push(start === prev ? String(start) : `${start}–${prev}`);
    start = prev = day;
  }
  return parts.join(', ');
}

/** RENDER: sync a month-day disclosure summary from selected chips. */
function syncMonthDayDisclosureSummary(chipRowId,summaryId){
  const summary = $(summaryId);
  if(!summary)return;
  const days = $(chipRowId) ? selectedMonthDaysFrom(chipRowId) : [];
  summary.textContent = formatMonthDaySummary(days);
  summary.title = days.length ? formatMonthDaySummary(days) : 'any day of the month';
}

/** RENDER: collapse month-day chip grids (detail schedule starts compact). */
function collapseMonthDayDisclosures(){
  [
    ['detail-monthday-toggle','detail-monthday-chips'],
    ['detail-preferred-monthday-toggle','detail-preferred-monthday-chips']
  ].forEach(([toggleId,rowId])=>{
    const toggle = $(toggleId);
    const row = $(rowId);
    if(row)row.hidden = true;
    if(toggle)toggle.setAttribute('aria-expanded','false');
  });
}

/** HANDLER: expand/collapse a month-day chip grid from its disclosure head. */
function toggleMonthDayDisclosure(toggle){
  if(!toggle)return;
  const rowId = toggle.getAttribute('aria-controls');
  const row = rowId ? $(rowId) : null;
  if(!row)return;
  const opening = toggle.getAttribute('aria-expanded') !== 'true';
  row.hidden = !opening;
  toggle.setAttribute('aria-expanded',String(opening));
}

// RENDER: draw weekday and month-day chips
function renderScheduleChips(prefix,h = {}){
  const weekdays = new Set(normalizeAllowedWeekdays(h.allowedWeekdays));
  const monthDays = new Set(normalizeAllowedMonthDays(h.allowedMonthDays));
  const weekdayWrap = $(`${prefix}-weekday-chips`);
  const monthWrap = $(`${prefix}-monthday-chips`);
  if(weekdayWrap){
    weekdayWrap.innerHTML = WEEKDAY_LABELS.map((label,day)=>{
      const on = weekdays.has(day);
      return `<button type="button" class="schedule-chip ${on ? 'on' : ''}" data-weekday="${day}" aria-pressed="${on}">${label}</button>`;
    }).join('');
  }
  if(monthWrap){
    monthWrap.innerHTML = Array.from({length:31},(_,i)=>{
      const day = i + 1;
      const on = monthDays.has(day);
      return `<button type="button" class="monthday-chip ${on ? 'on' : ''}" data-monthday="${day}" aria-pressed="${on}">${day}</button>`;
    }).join('');
  }
  const prefWeekdays = new Set(normalizeAllowedWeekdays(h.preferredWeekdays));
  const prefMonthDays = new Set(normalizeAllowedMonthDays(h.preferredMonthDays));
  const prefWeekdayWrap = $(`${prefix}-preferred-weekday-chips`);
  const prefMonthWrap = $(`${prefix}-preferred-monthday-chips`);
  if(prefWeekdayWrap){
    prefWeekdayWrap.innerHTML = WEEKDAY_LABELS.map((label,day)=>{
      const on = prefWeekdays.has(day);
      return `<button type="button" class="schedule-chip preferred ${on ? 'on' : ''}" data-weekday="${day}" aria-pressed="${on}">${label}</button>`;
    }).join('');
  }
  if(prefMonthWrap){
    prefMonthWrap.innerHTML = Array.from({length:31},(_,i)=>{
      const day = i + 1;
      const on = prefMonthDays.has(day);
      return `<button type="button" class="monthday-chip preferred ${on ? 'on' : ''}" data-monthday="${day}" aria-pressed="${on}">${day}</button>`;
    }).join('');
  }
  for(const kind of ['', 'preferred-']){
    const id=`${prefix}-${kind}ordinal-rules`;
    $(id)?.remove();
    const wrap=$(`${prefix}-${kind}monthday-chips`);
    if(wrap)wrap.parentElement.insertAdjacentHTML('afterend',ordinalWeekdayEditor(h[kind ? 'preferredOrdinalWeekdays' : 'allowedOrdinalWeekdays'],id));
  }
  if(prefix === 'detail'){
    collapseMonthDayDisclosures();
    syncMonthDayDisclosureSummary('detail-monthday-chips','detail-monthday-summary');
    syncMonthDayDisclosureSummary('detail-preferred-monthday-chips','detail-preferred-monthday-summary');
  }
}

// PURE: convert minutes to HH:MM
function minutesToTimeInput(minutes){
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${String(h).padStart(2,'0')}:${String(m).padStart(2,'0')}`;
}
// PURE: parse HH:MM losslessly. The native picker suggests five-minute values,
// but a valid typed minute is never silently rewritten.
function timeInputToMinutes(value){
  if(!value)return null;
  const [h,m] = value.split(':').map(Number);
  if(Number.isNaN(h) || Number.isNaN(m))return null;
  return normalizeTimeMinutes(h * 60 + m);
}
// PURE: ms timestamp -> "YYYY-MM-DD" for <input type="date">
function dateInputValue(ts){
  if(!ts)return '';
  return dateKey(ts);
}
// PURE: ms timestamp -> "HH:mm" for <input type="time">
function timeInputValue(ts){
  if(!ts)return '';
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2,'0');
  const mm = String(d.getMinutes()).padStart(2,'0');
  return `${hh}:${mm}`;
}
// PURE: task due row — date + optional time → eventTime ms, or null when no time set.
function parseTaskWhen(dateValue,timeValue){
  if(!timeValue || !String(timeValue).trim())return null;
  if(!dateValue)return null;
  const ts = new Date(`${dateValue}T${timeValue}`).getTime();
  return Number.isFinite(ts) ? ts : null;
}
// HANDLER: toggle schedule chip on tap
function toggleScheduleChip(e){
  const btn = e.target.closest('.schedule-chip[data-weekday],.monthday-chip[data-monthday]');
  if(!btn)return;
  btn.classList.toggle('on');
  btn.setAttribute('aria-pressed',String(btn.classList.contains('on')));
  if(btn.closest('#detail-weekday-chips,#detail-monthday-chips,#detail-preferred-weekday-chips,#detail-preferred-monthday-chips')){
    setDetailDirty();
  }
  if(btn.closest('#detail-monthday-chips')){
    syncMonthDayDisclosureSummary('detail-monthday-chips','detail-monthday-summary');
  }else if(btn.closest('#detail-preferred-monthday-chips')){
    syncMonthDayDisclosureSummary('detail-preferred-monthday-chips','detail-preferred-monthday-summary');
  }
}

// RENDER: build the add-topic pill button
function createAddTopicPill(){
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'topic-chip topic-chip-add';
  btn.dataset.topicAdd = '';
  btn.setAttribute('aria-label','new topic');
  btn.innerHTML = '<i class="ti ti-plus" aria-hidden="true"></i>new topic';
  return btn;
}

// RENDER: build the add-place pill button (opens the location picker).
function createAddLocationPill(){
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'topic-chip topic-chip-add location-chip-add';
  btn.dataset.locationAdd = '';
  btn.setAttribute('aria-label','new place');
  btn.innerHTML = '<i class="ti ti-plus" aria-hidden="true"></i>new place';
  return btn;
}

// HYBRID: swap pill for input and wire commit
function beginNewTopicInput(containerId){
  const wrap = $(containerId);
  if(!wrap)return;
  if(wrap.querySelector('.topic-chip-input')){
    wrap.querySelector('.topic-chip-input')?.focus();
    return;
  }
  const pill = wrap.querySelector('[data-topic-add]');
  if(!pill)return;
  const row = pill.closest('.tag-row');
  setTagPickerExpanded(row,true);
  const editor = document.createElement('div');
  editor.className = 'new-topic-editor';
  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'topic-chip topic-chip-input';
  input.maxLength = 32;
  input.placeholder = 'Topic name';
  input.setAttribute('aria-label','Topic name');
  const initialName = cleanTopic(row.querySelector('.tag-search').value);
  input.value = initialName;
  input.autocomplete = 'off';
  input.autocorrect = 'off';
  input.spellcheck = false;
  input.enterKeyHint = 'done';
  const add = document.createElement('button');
  add.type = 'button';
  add.className = 'btn';
  add.textContent = 'Add topic';
  add.disabled = !initialName;
  input.addEventListener('input',()=>{ add.disabled = !cleanTopic(input.value); });
  editor.append(input,add);
  pill.replaceWith(editor);
  input.focus({preventScroll:true});
  if(typeof updateKeyboardLift === 'function')updateKeyboardLift();
  if(typeof keepFocusedInputVisible === 'function')keepFocusedInputVisible();
  let settled = false;
  const restorePill = ()=>{
    if(editor.isConnected)editor.replaceWith(pill);
  };
  const commit = (returnFocus = false)=>{
    if(settled || !editor.isConnected)return;
    settled = true;
    const topic = cleanTopic(input.value);
    restorePill();
    if(!topic)return;
    const existing = normalizeTopics(topicOptions());
    if(!existing.some(item=>item.toLowerCase() === topic.toLowerCase())){
      updateSortSetting({topics:normalizeTopics([...existing,topic])},{renderNow:false});
    }
    const nextSelected = normalizeTopics([...selectedTopicsFrom(containerId),topic]);
    const locs = selectedLocationIdsFrom(containerId);
    const prefs = selectedLocationPrefsFrom(containerId);
    renderTagChips(containerId,nextSelected,locs,null,prefs);
    renderTopicList();
    if(containerId === 'detail-topic-chips')setDetailDirty();
    render();
    if(returnFocus)wrap.querySelector('[data-topic-add]')?.focus({preventScroll:true});
  };
  // Keep the input mounted until click on touch browsers that blur it on press.
  add.addEventListener('pointerdown',e=>e.preventDefault());
  add.addEventListener('click',()=>commit(true));
  editor.addEventListener('focusout',()=>{
    setTimeout(()=>{
      if(settled || !editor.isConnected || editor.contains(document.activeElement))return;
      if(cleanTopic(input.value) !== initialName)commit();
      else restorePill();
    },0);
  });
  editor.addEventListener('keydown',e=>{
    if(e.isComposing)return;
    if(e.key === 'Enter' && e.target === input){
      e.preventDefault();
      if(!add.disabled)commit(true);
    }else if(e.key === 'Escape'){
      e.preventDefault();
      e.stopPropagation();
      settled = true;
      restorePill();
      pill.focus({preventScroll:true});
    }
  });
}

// HANDLER: toggle topic chip on tap
function toggleTopicChip(e){
  const btn = e.target.closest('.topic-chip[data-topic]');
  if(!btn)return;
  btn.classList.toggle('on');
  btn.setAttribute('aria-pressed',String(btn.classList.contains('on')));
  // This edit changes the DOM directly. A later Cancel or item open must
  // repaint saved selections even when its render inputs match the cache.
  renderTagChipsSigs.delete(btn.closest('.topic-chip-row'));
  const row = btn.closest('.tag-row');
  if(row)filterTagChoices(row);
  if(btn.closest('#detail-topic-chips'))setDetailDirty();
}

// RENDER: draw removable topic list
function renderTopicList(){
  const list = $('topic-list');
  if(!list)return;
  const topics = topicOptions();
  list.innerHTML = topics.length
    ? topics.map(topic=>`<button type="button" class="topic-chip" data-remove-topic="${escapeHtml(topic)}">${escapeHtml(topic)} <i class="ti ti-x" aria-hidden="true"></i></button>`).join('')
    : '<span class="topic-chip empty">no topics</span>';
}

// HYBRID: add topic, update state, re-render
function addTopicFromInput(inputId,options = {}){
  const input = $(inputId);
  if(!input)return;
  const topic = cleanTopic(input.value);
  if(!topic){input.focus();return;}
  const topics = normalizeTopics([...topicOptions(),topic]);
  updateSortSetting({topics},{renderNow:false});
  input.value = '';
  input.blur();
  renderTopicList();
  const autoSelect = options.autoSelect;
  const addSelected = autoSelect ? normalizeTopics([...selectedAddTopics(),topic]) : selectedAddTopics();
  renderTagChips('ting-tag-chips',addSelected,selectedLocationIds(),null,selectedLocationPrefs());
  if(detailIdx !== null){
    const detailSelected = autoSelect
      ? normalizeTopics([...selectedTopicsFrom('detail-topic-chips'),topic])
      : currentDetailTune().topics;
    renderTagChips('detail-topic-chips',detailSelected,[]);
    if(autoSelect)setDetailDirty();
  }
  render();
}

// HANDLER: add topic from input field
function addTopic(){
  addTopicFromInput('topic-name');
}

// HYBRID: remove topic and refresh views
function removeTopic(topic){
  const key = topic.toLowerCase();
  const topics = topicOptions().filter(item=>item.toLowerCase() !== key);
  updateSortSetting({topics},{renderNow:false});
  const data = load().map(h=>({
    ...h,
    topics:normalizeTopics(h.topics).filter(item=>item.toLowerCase() !== key)
  }));
  save(data);
  renderTopicList();
  renderTagChips('ting-tag-chips',selectedAddTopics(),selectedLocationIds(),null,selectedLocationPrefs());
  if(detailIdx !== null){
    const tune = currentDetailTune();
    renderTagChips('detail-topic-chips',tune.topics,[]);
  }
  if((typeof homeTopicFilter !== 'undefined' && filterHasKey(homeTopicFilter, key, {caseInsensitive:true}))
    || (typeof overviewTopicFilter !== 'undefined' && filterHasKey(overviewTopicFilter, key, {caseInsensitive:true}))){
    // Shared filters: remove only the deleted topic, preserving other selections.
    removeSharedFilter('topic', key);
  }
  refreshOpenViews();
}

// PURE: compute home topic filter choices
function homeTopicChoices(data){
  return topicFilterChoices(data);
}

function matchesHomeTopic(h,topic){
  return matchesTopicFilter(h,topic);
}

let lastUnsearchedHomeCardCount = 0;

function homeSearchAvailable(dataOverride = null){
  // The desktop bar always keeps search next to add. Phone search stays
  // tucked away until there is a list worth filtering.
  if(document.body.classList.contains('replica-display-mode'))return true;
  if(typeof paneTierActive === 'function' && paneTierActive())return true;
  if(lastUnsearchedHomeCardCount >= 10)return true;
  const data = Array.isArray(dataOverride) ? dataOverride : load();
  return data.some(h=>h.type === 'task' && isTaskDone(h));
}

let dockSettledWithoutSearch = false; // Home has shown a dock without Search this visit
// RENDER: toggle overview and Search from the settled Home presentation.
// Search results never overwrite the cached unsearched count, so narrowing a
// query cannot make its own control disappear.
function updateSortButton(settled = false,dataOverride = null){
  const data = Array.isArray(dataOverride) ? dataOverride : load();
  const count = data.length;
  if(settled && !searchQuery.trim()){
    lastUnsearchedHomeCardCount = document.querySelectorAll('#list .ting-card').length;
  }
  const canSearch = homeSearchAvailable(data);
  $('open-overview').classList.toggle('is-hidden',count < 1);
  $('open-overview').disabled = count < 1;
  // `settled` is false while booting, so a list that starts out searchable
  // keeps the dock centered; only a mid-visit arrival holds its neighbors still.
  const dock = $('open-search').closest('.bottom-nav');
  if(!canSearch){
    dock?.classList.remove('search-arrived');
    if(settled && count)dockSettledWithoutSearch = true;
  }else if(dockSettledWithoutSearch){
    dock?.classList.add('search-arrived');
    dockSettledWithoutSearch = false;
  }
  $('open-search').classList.toggle('is-hidden',!canSearch);
  $('open-search').disabled = !canSearch;
  const barOverview = $('bar-open-overview');
  if (barOverview) {
    barOverview.classList.toggle('is-hidden',count < 1);
    barOverview.disabled = count < 1;
  }
  const barSearch = $('bar-open-search');
  if (barSearch) {
    barSearch.classList.toggle('is-hidden',!canSearch);
    barSearch.disabled = !canSearch;
  }
  if(!canSearch)closeSearch({render:false});
}

// PURE: whether the search chrome is open (phone nav or wide app bar).
function isSearchOpen(){
  const wide = paneTierActive();
  if(wide)return !!$('app-bar-search')?.classList.contains('is-open');
  return !!document.querySelector('.bottom-nav')?.classList.contains('search-open');
}

// RENDER: sync search bar to query state
function updateSearchUi(){
  const nav = document.querySelector('.bottom-nav');
  const input = $('habit-search');
  const searchBtn = $('open-search');
  const barSearchBtn = $('bar-open-search');
  const clearBtn = $('clear-search');
  if(!input || (!nav && !barSearchBtn))return;
  const open = isSearchOpen();
  const empty = !searchQuery.trim();
  // The field must live in the active tier's wrapper before any chrome sync —
  // a missed tierchange otherwise opens an empty pill that cannot take focus
  // (the "search mode but nothing to type, no keyboard" failure).
  if(typeof reparentSearch === 'function')reparentSearch();
  const wide = paneTierActive();
  // One tier owns the open state; strip classes the other tier left behind.
  if(wide && nav)nav.classList.remove('search-open');
  const barSearchWrap = $('app-bar-search');
  if(!wide && barSearchWrap)barSearchWrap.classList.remove('is-open');
  if(input.value !== searchQuery)input.value = searchQuery;
  document.body.classList.toggle('search-active',open);
  const syncSearchToggle = (btn)=>{
    if(!btn)return;
    btn.classList.toggle('is-on',open);
    btn.setAttribute('aria-pressed',String(open));
    btn.setAttribute('aria-label',open ? 'close search' : 'search habits');
    const icon = btn.querySelector('i');
    if(icon){
      icon.className = open ? 'ti ti-x' : 'ti ti-search';
      icon.setAttribute('aria-hidden','true');
    }
  };
  syncSearchToggle(searchBtn);
  syncSearchToggle(barSearchBtn);
  const navSearchWrap = $('nav-search');
  if (navSearchWrap){
    navSearchWrap.setAttribute('aria-hidden',String(!open));
    navSearchWrap.classList.toggle('is-empty',empty);
  }
  if (barSearchWrap) {
    barSearchWrap.setAttribute('aria-hidden',String(!open));
    barSearchWrap.classList.toggle('is-open',open);
    barSearchWrap.classList.toggle('is-empty',empty);
  }
  if(clearBtn){
    clearBtn.hidden = !open;
    clearBtn.setAttribute('aria-label',empty ? 'close search' : 'clear search');
  }
}

// HYBRID: open/close search, focus, render
function setSearchOpen(open,options = {}){
  const nav = document.querySelector('.bottom-nav');
  const input = $('habit-search');
  if(!input)return;
  if(!open && typeof cancelScheduledSearchRender === 'function')cancelScheduledSearchRender();
  // Put the field in the tier-correct wrapper FIRST: focus() silently no-ops
  // on an input inside a display:none wrapper, which reads to the user as
  // "search opened but there is nothing to type and no keyboard".
  if(typeof reparentSearch === 'function')reparentSearch();
  const wide = paneTierActive();
  syncSearchDockExit(nav,open);
  const previousQuery = searchQuery;
  if(options.clear)searchQuery = '';
  if (wide) {
    const barSearch = $('app-bar-search');
    if (barSearch) barSearch.classList.toggle('is-open',open);
    if (nav) nav.classList.remove('search-open');
  } else {
    if (nav) nav.classList.toggle('search-open',open);
    const barSearch = $('app-bar-search');
    if (barSearch) barSearch.classList.remove('is-open');
  }
  updateSearchUi();
  syncBrowserBack();
  if(open){
    // Reset before focusing: a later reset fights keyboard viewport panning.
    const pane = document.querySelector('.pane-list');
    if(pane)pane.scrollTo({top:0,behavior:'instant'});
    window.scrollTo({top:0,left:0,behavior:'instant'});
  }
  if(open && options.focus !== false){
    input.focus({preventScroll:true});
  }else if(!open && document.activeElement === input){
    input.blur();
  }
  updateKeyboardLift();
  // Opening/closing empty search only changes chrome. Rebuilding the agenda
  // here makes its rows flash while the keyboard is animating.
  if(options.render === false)return;
  if(!open && !searchQuery){
    // Let the keyboard dismiss and the header paint before restoring a
    // filtered agenda. A quick close before the debounce needs no rebuild.
    _searchRenderedQuery = '';
    if(_homeSearchIndexCache){
      // A result can open a page in this same tap. Wait for its slide (or
      // cancellation) before restoring Home, even if another page took over.
      const restoreHome = ()=>{
        if(searchQuery || !_homeSearchIndexCache)return;
        const entering = [...document.querySelectorAll('.sheet-wrap.open.sheet-entering')]
          .find(sheet=>isSheetEntering(sheet.id));
        if(entering)afterSheetEntry(entering.id,()=>requestAnimationFrame(()=>setTimeout(restoreHome,0)));
        else render();
      };
      requestAnimationFrame(()=>setTimeout(restoreHome,0));
    }
  }else if(previousQuery !== searchQuery)render();
}

// HYBRID: close and clear search UI
function closeSearch(options = {}){
  const open = isSearchOpen();
  if(!open && !searchQuery && document.activeElement !== $('habit-search'))return;
  const active = Boolean(searchQuery.trim()) || open;
  setSearchOpen(false,{
    clear:options.clear !== false,
    focus:false,
    render:options.render ?? active
  });
}

// PURE: decide if tap dismisses search
function shouldDismissSearchFromTap(target){
  if(!target?.closest)return false;
  if(!isSearchOpen())return false;
  // Close/clear controls handle their own clicks — don't double-fire dismiss
  // here or the follow-up click reopens search (toggle sees it already closed).
  if(target.closest('#habit-search,#clear-search,#open-search,#bar-open-search'))return false;
  if(target.closest('.sheet-wrap.open,.home-search-action,#voice-panel'))return false;
  if(searchQuery.trim() && target.closest('.swipe-row,.ting-card,.swipe-actions'))return false;
  return true;
}

// PURE: next planned log object (preserves timed / locationId)
function nextPlannedLogEntry(h){
  return (typeof planLogEntries === 'function' ? planLogEntries(h.logs) : normalizeLogs(h.logs).filter(isPlanLog))[0] || null;
}

// PURE: get next planned log timestamp
function nextPlannedLog(h){
  const entry = nextPlannedLogEntry(h);
  return entry ? logTime(entry) : null;
}

// PURE: compute next-eligible label text
function nextEligibleCopy(h){
  if(!hasDaySchedule(h))return '';
  const distance = nextEligibleDistance(h);
  if(distance === null)return 'no matching day soon';
  if(distance === 0)return 'available today';
  if(distance === 1)return 'available tomorrow';
  const next = nextEligibleDate(h);
  if(distance <= 6)return `available ${new Date(next).toLocaleDateString(undefined,{weekday:'short'})}`;
  return `available ${new Date(next).toLocaleDateString(undefined,{month:'short',day:'numeric'})}`;
}

// PURE: compute short next-eligible label
function nextEligibleShort(h){
  if(!hasDaySchedule(h))return '';
  const distance = nextEligibleDistance(h);
  if(distance === null)return '-';
  if(distance === 0)return '';
  return `${distance}d`;
}

// PURE: compute compact plan day label
function compactPlanLabel(ts){
  const days = calendarDayDiff(ts);
  if(days === null)return '';
  if(days <= 0)return '';
  return `${days}d`;
}

// PURE: compact task due label for card pill
function compactDueLabel(ts,hardDue){
  const left = daysUntil(ts);
  if(left === null)return '';
  if(left < 0)return `${Math.abs(left)}d${hardDue ? '!' : ''}`;
  if(left === 0)return 'today';
  if(left === 1)return 'tmrw';
  if(left <= 7)return `${left}d`;
  return new Date(ts).toLocaleDateString(undefined,{month:'short',day:'numeric'});
}

// PURE: compact scheduled time label for card pill / strip
function compactScheduledLabel(ts){
  const left = daysUntil(ts);
  if(left === null)return '';
  if(left < 0)return 'past';
  const time = new Date(ts).toLocaleTimeString(undefined,{hour:'numeric',minute:'2-digit'});
  if(left === 0)return time;
  if(left === 1)return 'tmrw';
  if(left <= 6)return new Date(ts).toLocaleDateString(undefined,{weekday:'short'});
  return new Date(ts).toLocaleDateString(undefined,{month:'short',day:'numeric'});
}

// PURE: keep cue pills narrow; full text remains in title/tooltips.
function compactPillText(value,max = 10){
  const text = String(value || '').trim();
  if(text.length <= max)return text;
  return `${text.slice(0,Math.max(1,max - 1))}…`;
}

// PURE: whole-calendar-day rhythm boundary for cue copy. Fractional rhythms
// (3×/2d → 0.67d) would otherwise print floats ("Due in 0.666666666 days").
// Ceil matches the planner's `days >= target` day eligibility: the first due
// calendar day is ceil(target), so cues never disagree with the agenda.
function cueDayBoundary(target){
  return Math.max(1,Math.ceil(Number(target) || 7));
}

// PURE: compute keep-up cue text
function buildCue(h,days,target){
  if(days === null)return 'Ready for first entry';
  if(days < 0)return 'Coming up';
  const remaining = cueDayBoundary(target) - days;
  if(remaining < 0){
    const overdue = Math.abs(remaining);
    if(overdue === 1)return '1 day overdue';
    if(overdue <= 7)return `${overdue} days overdue`;
    // Weeks can round to one (e.g. 9 days) — singular must not be missed.
    const weeks = Math.round(overdue / 7);
    return weeks === 1 ? '1 week overdue' : `${weeks} weeks overdue`;
  }
  if(remaining === 0)return 'Due today';
  if(remaining === 1)return 'Due tomorrow';
  if(remaining <= 3)return `Due in ${remaining} days`;
  if(days <= target * 0.5)return 'On track';
  return `${remaining} days left`;
}

// PURE: compute reduce cue text
function limitCue(h,days,target){
  if(days === null)return 'No entries yet';
  if(days < 0)return 'Coming up';
  const remaining = cueDayBoundary(target) - days;
  if(remaining > 1)return `Wait ${remaining} days`;
  if(remaining === 1)return 'Wait 1 more day';
  if(remaining === 0)return 'Okay today';
  return 'Okay again';
}

// PURE: compute card status cue text
function cardCue(h){
  if(isEventItem(h))return eventCue(h);
  if(isOpportunityHabit(h) && !hasPlannedToday(h)){
    if(habitIsSnoozed(h))return 'Snoozed for now';
    if(completedToday(h))return 'Done today';
    if(opportunityDoingNow(h,dayStart(Date.now())))return 'Doing now';
    const days = daysSince(h.lastLog);
    const remaining = days == null ? 0 : opportunityGapDays(h)-days;
    if(remaining===1)return 'Available in 1 day';
    if(remaining>0)return `Available in ${remaining} days`;
    const today = typeof _homeRenderedWeek === 'undefined' ? null
      : _homeRenderedWeek?.days?.find(day=>day.dayBase === dayStart(Date.now()));
    const placed = (today?.timeline || []).some(row=>['fill','scheduled'].includes(row.kind)
      && (row.h?.hid || row.hid) === h.hid);
    return placed ? 'Ready today' : opportunityTrigger(h) === 'location'
      ? 'Waiting to be near a place' : 'Waiting for matching weather';
  }
  const days = daysSince(h.lastLog);
  const target = effectiveTarget(h);
  const plan = nextPlannedLog(h);
  if(typeof habitIsSnoozed === 'function' ? habitIsSnoozed(h) : (h.snoozedUntil && Date.now() < h.snoozedUntil))return 'Snoozed for now';
  if(h.type === 'task')return taskCue(h);
  if(plan && dateKey(plan) === dateKey(Date.now()) && h.type !== 'zero')return 'Planned today';
  const planBy = typeof habitPlanByDate === 'function' ? habitPlanByDate(h) : h.planByDate;
  if(planBy != null && (h.type === 'keepup' || h.type === 'reduce')){
    const left = daysUntil(planBy);
    if(left !== null){
      if(left < 0)return `${Math.abs(left)}d behind on planning`;
      if(left === 0)return 'Needs a day by today';
      if(left === 1)return 'Needs a day by tomorrow';
      if(left <= 7)return `Needs a day in ${left}d`;
      return `Needs a day by ${new Date(planBy).toLocaleDateString(undefined,{month:'short',day:'numeric'})}`;
    }
  }
  if(days === null){
    if(h.type === 'zero')return 'Nothing logged';
    return 'Ready to start';
  }
  if(days < 0)return 'Coming up';
  if(h.type === 'keepup')return buildCue(h,days,target);
  if(h.type === 'reduce')return limitCue(h,days,target);
  if(days === 0)return 'Clean today';
  if(days === 1)return '1 day clean';
  return `${days} days clean`;
}

// PURE: event status cue (local appointments and synced calendar meetings).
// Matches taskCue/cardCue sentence case, surfaces live progress, and avoids
// repeating the start clock when the top-right agenda pill already shows it.
function eventCue(h,agendaRow = null,options = {}){
  const now = Number.isFinite(options.now) ? options.now : Date.now();
  const hasClockPill = Boolean(options.hasClockPill);
  const start = agendaRow && Number.isFinite(agendaRow.start)
    ? agendaRow.start
    : (Number.isFinite(h?.eventTime) ? h.eventTime : null);
  const durationMs = Math.max(0,Number(agendaRow?.durationMinutes ?? h?.durationMinutes) || 0) * 60000;
  const end = agendaRow && Number.isFinite(agendaRow.end)
    ? agendaRow.end
    : (start != null && durationMs > 0 ? start + durationMs : null);
  if(start != null){
    const endLabel = end != null && end > start
      ? new Date(end).toLocaleTimeString(undefined,{hour:'numeric',minute:'2-digit'})
      : '';
    if(start <= now && end != null && end > now){
      return endLabel ? `Now · until ${endLabel}` : 'Happening now';
    }
    if((end != null && end <= now) || (end == null && start < now)){
      const left = daysUntil(start);
      if(left === 0)return endLabel ? `Ended at ${endLabel}` : 'Ended';
      return capitalizeFirst(scheduledWhenLabel(start)) || 'Ended';
    }
    if(hasClockPill){
      const left = daysUntil(start);
      const dayPart = left === 0 ? 'Today'
        : left === 1 ? 'Tomorrow'
        : left != null && left > 1 ? `In ${left}d`
        : 'Scheduled';
      return endLabel ? `${dayPart} · until ${endLabel}` : dayPart;
    }
    return capitalizeFirst(scheduledWhenLabel(start)) || 'Scheduled';
  }
  if(isLocalAppointment(h)){
    const a = h.appointment;
    if(a.repeat === 'monthly' && typeof ordinalWeekdaySummary === 'function'){
      return capitalizeFirst(ordinalWeekdaySummary(a.ordinalWeekdays)) || 'Scheduled';
    }
    if(a.repeat === 'weekly' && a.weekdays?.length){
      return `Every ${a.weekdays.map(d=>WEEKDAY_LABELS[d]).join(', ')}`;
    }
  }
  return 'Scheduled';
}

// PURE: task status cue
function taskCue(h){
  if(h.lastLog !== null)return 'Done';
  if(h.eventTime !== null){
    if(typeof scheduledWhenLabel === 'function')return capitalizeFirst(scheduledWhenLabel(h.eventTime));
    return 'Scheduled';
  }
  if(h.dueDate === null)return 'Someday';
  const left = daysUntil(h.dueDate);
  if(left === null)return 'Due';
  if(left < 0)return h.hardDue ? `${Math.abs(left)}d past deadline` : `${Math.abs(left)}d overdue`;
  if(left === 0)return 'Due today';
  if(left === 1)return 'Due tomorrow';
  if(left <= 7)return `Due in ${left}d`;
  return `Due ${new Date(h.dueDate).toLocaleDateString(undefined,{month:'short',day:'numeric'})}`;
}

// PURE: capitalize the first letter of a string
function capitalizeFirst(s){
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}

// Reuse the two locale formatters across rows. Recreate them on return
// from the background in case the user changed time zones or languages.
const homeClocks = new Map();
document.addEventListener('visibilitychange',()=>homeClocks.clear());
window.addEventListener('languagechange',()=>homeClocks.clear());
function compactHomeTime(ts){
  if(!Number.isFinite(Number(ts)))return '';
  const d = new Date(Number(ts));
  const withMinutes = Boolean(d.getMinutes());
  if(!homeClocks.has(withMinutes)){
    homeClocks.set(withMinutes,new Intl.DateTimeFormat(undefined,{
      hour:'numeric',...(withMinutes ? {minute:'2-digit'} : {}),hour12:true
    }));
  }
  return homeClocks.get(withMinutes).format(d).replace(/\s+/g,'').toUpperCase();
}

// PURE: compact an effort estimate without implying false precision.
function compactHomeDuration(minutes){
  const value = Math.max(0,Number(minutes) || 0);
  if(value < 60)return `${Math.round(value)}m`;
  const hours = Math.round((value / 60) * 10) / 10;
  return `${Number.isInteger(hours) ? hours.toFixed(0) : hours}h`;
}

// PURE: compute card tone class
function cardTone(h){
  if(isLocalAppointment(h))return 'plan';
  if(typeof habitIsSnoozed === 'function' ? habitIsSnoozed(h) : (h.snoozedUntil && Date.now() < h.snoozedUntil))return 'quiet';
  if(hasPlannedToday(h) && h.type !== 'zero')return 'plan';
  return scoreTone(progressScore(h));
}

// PURE: build card meta pills markup
function cardMeta(h,options = {}){
  if(isLocalAppointment(h)){
    if(options.minimalOnly){
      if(options.suppressScheduled)return options.extraPills || '';
      const a=h.appointment,label=a.repeat==='weekly' ? `every ${a.weekdays.map(d=>WEEKDAY_LABELS[d]).join(', ')} · ${compactHomeDuration(h.durationMinutes)}` : appointmentSummary(h);
      return `${options.extraPills || ''}<span class="context-pill scheduled"><i class="ti ti-calendar-time" aria-hidden="true"></i>${escapeHtml(label)}</span>`;
    }
    const parts = [];
    if(options.extraPills)parts.push(options.extraPills);
    if(!options.suppressScheduled){
      const a=h.appointment,label=a.repeat==='weekly' ? `every ${a.weekdays.map(d=>WEEKDAY_LABELS[d]).join(', ')} · ${compactHomeDuration(h.durationMinutes)}` : appointmentSummary(h);
      parts.push(`<span class="context-pill scheduled"><i class="ti ti-calendar-time" aria-hidden="true"></i>${escapeHtml(label)}</span>`);
    }else if((options.forceDuration || sortSettings.showDurationOnCards) && h.durationMinutes){
      parts.push(`<span class="context-pill" title="duration ${Math.round(h.durationMinutes)} minutes"><i class="ti ti-clock" aria-hidden="true"></i>${compactHomeDuration(h.durationMinutes)}</span>`);
    }
    const topics = normalizeTopics(h.topics);
    if(options.forceTopics || sortSettings.showTopicsOnCards){
      topics.slice(0,2).forEach(topic=>{
        parts.push(`<span class="context-pill quiet" title="${escapeHtml(`topic: ${topic}`)}"><i class="ti ti-tag" aria-hidden="true"></i>${escapeHtml(compactPillText(topic,10))}</span>`);
      });
      if(topics.length > 2)parts.push(`<span class="context-pill quiet" title="more topics">+${topics.length - 2}</span>`);
    }
    if(options.forceLocation || sortSettings.showLocationOnCards){
      const registry = locationOptions();
      const locIds = normalizeLocationIds(h.locationIds,registry);
      locIds.slice(0,2).forEach(id=>{
        const loc = locationById(id,registry);
        if(!loc)return;
        parts.push(`<span class="context-pill quiet" title="${escapeHtml(`location: ${loc.name}`)}"><i class="ti ti-map-pin" aria-hidden="true"></i>${escapeHtml(compactPillText(loc.name,10))}</span>`);
      });
      if(locIds.length > 2)parts.push(`<span class="context-pill quiet" title="more locations">+${locIds.length - 2}</span>`);
    }
    return parts.join('');
  }
  if(options.minimalOnly){
    if(h.type === 'task'){
      if(h.eventTime !== null){
        if(options.suppressScheduled)return '';
        return `<span class="context-pill scheduled" title="${escapeHtml(entryWhen(h.eventTime))}"><i class="ti ti-calendar-time" aria-hidden="true"></i>${escapeHtml(compactScheduledLabel(h.eventTime))}</span>`;
      }
      if(h.dueDate === null)return '<span class="context-pill due icon-only" title="no due date"><i class="ti ti-flag" aria-hidden="true"></i></span>';
      return `<span class="context-pill due ${h.hardDue ? 'hard' : ''}" title="${escapeHtml(`due ${entryWhen(h.dueDate)}`)}"><i class="ti ti-flag" aria-hidden="true"></i>${escapeHtml(compactDueLabel(h.dueDate,h.hardDue))}</span>`;
    }
    if(h.type !== 'zero')return `<span class="context-pill" title="${isOpportunityHabit(h) ? 'at most this often' : 'how often'}"><i class="ti ti-repeat" aria-hidden="true"></i>${isOpportunityHabit(h) ? '≤1/' + opportunityGapDays(h) + 'd' : formatRhythmLabel(h.target || 7)}</span>`;
    return '<span class="context-pill" title="avoid"><i class="ti ti-ban" aria-hidden="true"></i>stop</span>';
  }
  const plan = nextPlannedLog(h);
  const parts = [];
  if(options.extraPills)parts.push(options.extraPills);
  if(h.sample && (options.forceSample || sortSettings.showSampleOnCards))parts.push('<span class="context-pill quiet" title="sample habit"><i class="ti ti-test-pipe" aria-hidden="true"></i>sample</span>');
  if(h.pinned && (options.forcePinned || sortSettings.showPinnedOnCards))parts.push('<span class="context-pill pin" title="pinned"><i class="ti ti-pin" aria-hidden="true"></i></span>');
  if(h.type === 'task' && (options.forceTaskDate || sortSettings.showTaskDateOnCards)){
    if(h.eventTime !== null){
      // When today's agenda already renders a "scheduled at HH:MM" pill for
      // this card (see agendaCardPill), skip the duplicate here so the time
      // never appears twice with an identical calendar icon.
      if(!options.suppressScheduled){
        parts.push(`<span class="context-pill scheduled" title="${escapeHtml(entryWhen(h.eventTime))}"><i class="ti ti-calendar-time" aria-hidden="true"></i>${escapeHtml(compactScheduledLabel(h.eventTime))}</span>`);
      }
    }else if(h.dueDate === null){
      parts.push('<span class="context-pill due icon-only" title="no due date"><i class="ti ti-flag" aria-hidden="true"></i></span>');
    }else{
      parts.push(`<span class="context-pill due ${h.hardDue ? 'hard' : ''}" title="${escapeHtml(`due ${entryWhen(h.dueDate)}`)}"><i class="ti ti-flag" aria-hidden="true"></i>${escapeHtml(compactDueLabel(h.dueDate,h.hardDue))}</span>`);
    }
  }else{
    const planBy = typeof habitPlanByDate === 'function' ? habitPlanByDate(h) : h.planByDate;
    if(planBy != null && (h.type === 'keepup' || h.type === 'reduce')){
      parts.push(`<span class="context-pill due" title="${escapeHtml(`needs a day by ${entryWhen(planBy)}`)}"><i class="ti ti-flag" aria-hidden="true"></i>${escapeHtml(compactDueLabel(planBy,false))}</span>`);
    }else if(options.forceRepetition || sortSettings.showRepetitionOnCards){
      if(h.type !== 'zero')parts.push(`<span class="context-pill" title="${isOpportunityHabit(h) ? 'at most this often' : 'how often'}"><i class="ti ti-repeat" aria-hidden="true"></i>${isOpportunityHabit(h) ? '≤1/' + opportunityGapDays(h) + 'd' : formatRhythmLabel(h.target || 7)}</span>`);
      else parts.push('<span class="context-pill" title="avoid"><i class="ti ti-ban" aria-hidden="true"></i>stop</span>');
    }
  }
  if((options.forceDuration || sortSettings.showDurationOnCards) && h.durationMinutes)parts.push(`<span class="context-pill" title="duration ${Math.round(h.durationMinutes)} minutes"><i class="ti ti-clock" aria-hidden="true"></i>${compactHomeDuration(h.durationMinutes)}</span>`);
  if(options.forceFlexibility || sortSettings.showFlexibilityOnCards){
    const earlyDays = habitEarlyWindowDays(h);
    const delayDays = habitDelayAllowanceDays(h);
    if(earlyDays)parts.push(`<span class="context-pill" title="may be scheduled up to ${earlyDays}d early"><i class="ti ti-arrow-left" aria-hidden="true"></i>${earlyDays}d</span>`);
    if(delayDays)parts.push(`<span class="context-pill" title="may run up to ${delayDays}d late"><i class="ti ti-arrow-right" aria-hidden="true"></i>${delayDays}d</span>`);
  }
  if(hasDaySchedule(h) && (options.forceDaySchedule || sortSettings.showDayScheduleOnCards)){
    const eligible = nextEligibleShort(h);
    const title = [scheduleSummary(h),nextEligibleCopy(h)].filter(Boolean).join(' · ');
    const prefClass = hasPreferredDays(h) ? ' has-preferred' : '';
    parts.push(`<span class="context-pill schedule${prefClass} ${eligible ? '' : 'icon-only'}" title="${escapeHtml(title)}"><i class="ti ti-calendar-time" aria-hidden="true"></i>${escapeHtml(eligible)}</span>`);
  }
  if(hasTimeWindow(h) && (options.forceTimeWindow || sortSettings.showTimeWindowOnCards)){
    parts.push(`<span class="context-pill time" title="allowed hours"><i class="ti ti-clock-hour-4" aria-hidden="true"></i>${escapeHtml(timeWindowSummary(h))}</span>`);
  }
  const topics = normalizeTopics(h.topics);
  if(options.forceTopics || sortSettings.showTopicsOnCards){
    topics.slice(0,2).forEach(topic=>{
      parts.push(`<span class="context-pill quiet" title="${escapeHtml(`topic: ${topic}`)}"><i class="ti ti-tag" aria-hidden="true"></i>${escapeHtml(compactPillText(topic,10))}</span>`);
    });
    if(topics.length > 2)parts.push(`<span class="context-pill quiet" title="more topics">+${topics.length - 2}</span>`);
  }
  if(options.forceLocation || sortSettings.showLocationOnCards){
    const registry = locationOptions();
    const locIds = normalizeLocationIds(h.locationIds,registry);
    locIds.slice(0,2).forEach(id=>{
      const loc = locationById(id,registry);
      if(!loc)return;
      parts.push(`<span class="context-pill quiet" title="${escapeHtml(`location: ${loc.name}`)}"><i class="ti ti-map-pin" aria-hidden="true"></i>${escapeHtml(compactPillText(loc.name,10))}</span>`);
    });
    if(locIds.length > 2)parts.push(`<span class="context-pill quiet" title="more locations">+${locIds.length - 2}</span>`);
  }
  if(plan && h.type !== 'zero' && (options.forcePlans || sortSettings.showPlansOnCards)){
    const planEntry = nextPlannedLogEntry(h);
    const label = planEntry && planTimed(planEntry)
      ? compactScheduledLabel(plan)
      : compactPlanLabel(plan);
    const titleBits = [`planned ${entryWhen(plan)}`];
    const locId = planEntry && planLocationId(planEntry);
    if(locId){
      const loc = locationById(locId);
      if(loc)titleBits.push(loc.name);
    }
    parts.push(`<span class="context-pill plan ${label ? '' : 'icon-only'}" title="${escapeHtml(titleBits.join(' · '))}"><i class="ti ti-calendar-event" aria-hidden="true"></i>${escapeHtml(label)}</span>`);
  }
  const snoozeReturn = typeof habitSnoozeReturnTs === 'function'
    ? habitSnoozeReturnTs(h)
    : ((h.snoozedUntil && Date.now() < h.snoozedUntil) ? h.snoozedUntil : null);
  if(snoozeReturn != null && (options.forceSnoozedUntil || sortSettings.showSnoozedUntilOnCards)){
    parts.push(`<span class="context-pill quiet" title="${escapeHtml(`snoozed until ${entryWhen(snoozeReturn)}`)}"><i class="ti ti-moon" aria-hidden="true"></i>${escapeHtml(entryWhen(snoozeReturn))}</span>`);
  }
  return parts.join('');
}

// PURE: home history shows entries, not an assessment of their rhythm.
// Keep interval tones in the detailed History view; a red log is still a log.
function homeTrailDays(today = new Date()){
  const shortDate = new Intl.DateTimeFormat(undefined,{month:'short',day:'numeric'});
  return Array.from({length:14},(_,i)=>{
    const ts = new Date(today.getFullYear(),today.getMonth(),today.getDate() - 13 + i).getTime();
    return {ts,key:dateKey(ts),label:i < 7 ? '' : i === 13 ? 'today' : shortDate.format(ts)};
  });
}

function cardTrail(h,days = homeTrailDays()){
  const logKeys = new Map();
  const {actual,plans} = logTimesReadonly(h.logs);
  // Both arrays are chronological. Older history cannot affect this strip.
  for(let i=plans.length-1;i>=0 && plans[i].ts>=days[0].ts;i--){
    logKeys.set(dateKey(plans[i].ts),'plan');
  }
  for(let i=actual.length-1;i>=0 && actual[i]>=days[0].ts;i--){
    logKeys.set(dateKey(actual[i]),'logged');
  }
  const lastWeekTones = days.slice(0,7).map(day=>logKeys.get(day.key));
  const loggedDays = lastWeekTones.filter(tone=>tone === 'logged').length;
  const plannedDays = lastWeekTones.filter(tone=>tone === 'plan').length;
  const lastWeekTone = loggedDays ? 'logged' : plannedDays ? 'plan' : 'empty';
  const weekLabel = `previous 7 days: ${loggedDays} logged ${loggedDays === 1 ? 'day' : 'days'}, ${plannedDays} planned ${plannedDays === 1 ? 'day' : 'days'}`;
  const lastWeek = `<span class="trail-week ${lastWeekTone}" title="${escapeHtml(weekLabel)}" aria-hidden="true"></span>`;
  const dayLabels = [];
  const thisWeek = days.slice(7).map(({key,label:dateLabel},i)=>{
    const tone = logKeys.get(key) || 'empty';
    const todayClass = i === 6 ? ' today' : '';
    const label = `${dateLabel}: ${tone === 'logged' ? 'logged' : tone === 'plan' ? 'planned' : 'no entry'}`;
    dayLabels.push(label);
    return `<span class="trail-dot ${tone}${todayClass}" title="${escapeHtml(label)}" aria-hidden="true"></span>`;
  }).join('');
  const label = `recent activity. ${weekLabel}. ${dayLabels.join('; ')}`;
  const hint = 'Recent activity: filled = logged, hollow = planned, faint = no entry. Left bar = previous 7 days; dots = past 7 days, ending today.';
  return `<div class="ting-trail" role="img" aria-label="${escapeHtml(label)}" title="${hint}">${lastWeek}${thisWeek}</div>`;
}

/** PURE: breakable progress crown-dial markup with 3-color status bar. */
function cardBreakableSlider(h){
  const total = typeof breakableTotalMinutes === 'function' ? breakableTotalMinutes(h) : clampDuration(h.durationMinutes);
  const rawDone = typeof breakableProgressMinutes === 'function' ? breakableProgressMinutes(h) : 0;
  const done = Math.min(rawDone,total);
  const bd = typeof breakableProgressBreakdown === 'function'
    ? breakableProgressBreakdown(h)
    : {manual:done,calendar:0,total};
  const cappedManual = Math.min(bd.manual,total);
  const cappedCal = Math.min(bd.calendar,total - cappedManual);
  const manualPct = total > 0 ? (cappedManual / total) * 100 : 0;
  const calPct = total > 0 ? (cappedCal / total) * 100 : 0;
  const isComplete = done >= total;
  const label = `progress ${done} of ${total} minutes`;
  return `<div class="breakable-progress" data-breakable-progress>
    <div class="breakable-progress-head">
      <span class="breakable-progress-title"><i class="ti ti-adjustments-horizontal" aria-hidden="true"></i>Progress</span>
      <span class="breakable-progress-label" aria-hidden="true">${done}/${total}m</span>
    </div>
    <div class="breakable-status-bar" aria-hidden="true">
      <span class="bar-calendar" style="width:${calPct}%"></span>
      <span class="bar-manual" style="width:${manualPct}%"></span>
      <span class="bar-adding" style="width:0%"></span>
    </div>
    <div class="breakable-scrub-row">
      <div class="crown-dial breakable-crown${isComplete ? ' complete' : ''}" role="slider" tabindex="0"
        aria-label="${escapeHtml(label)}" aria-valuemin="0" aria-valuemax="${total}" aria-valuenow="${done}"
        data-committed="${done}" data-total="${total}" data-calendar="${cappedCal}" data-manual="${cappedManual}">
        <canvas class="crown-canvas"></canvas>
      </div>
      <span class="breakable-scrub-hint"><i class="ti ti-arrows-horizontal" aria-hidden="true"></i></span>
    </div>
  </div>`;
}

// PURE: pending auto-complete window (normal auto-mark OR doing-now one-shot)
function pendingAutoMarkWindow(h,now = Date.now()){
  if(!h)return null;
  if(h.type === 'task' && h.lastLog !== null)return null;
  if(h.type !== 'task' && typeof completedToday === 'function' && completedToday(h,now))return null;

  const doing = typeof getDoingNow === 'function' ? getDoingNow() : null;
  if(doing && doing.hid === h.hid && doing.dayBase === dayStart(now)
    && doing.completionMode === 'auto'
    && typeof isDoingNowActive === 'function' && isDoingNowActive(doing,now)){
    const start = Number(doing.startedAt);
    const end = typeof doingNowAutoMarkDeadline === 'function'
      ? doingNowAutoMarkDeadline(doing)
      : (start + Math.max(1,Number(doing.sessionMinutes) || 30) * 60000);
    if(!Number.isFinite(start) || !Number.isFinite(end))return null;
    if(now < start || now >= end)return null;
    return {kind:'auto',start,end,doingNow:true};
  }

  if(typeof isAutoMark !== 'function' || !isAutoMark(h) || h.breakable)return null;
  if(h.type !== 'task')return null;
  const trigger = typeof effectiveAutoMarkTrigger === 'function'
    ? effectiveAutoMarkTrigger(h,now)
    : (h.eventTime != null
      ? h.eventTime
      : (h.dueDate !== null
        ? offsetCalendarDay(h.dueDate,-habitEarlyWindowDays(h))
        : null));
  if(trigger == null)return null;
  const delayMs = Math.max(0,Number(h.autoMarkMinutes) || 0) * 60000;
  const end = trigger + delayMs;
  if(now < trigger || now >= end)return null;
  return {kind:'auto',start:trigger,end};
}

// PURE: live session progress state for timer or pending auto-complete.
// Timer wins when running. While a session-confirm sheet is open for this
// card, hide the auto bar so the user isn't watching two countdowns.
function sessionProgressState(h,realIdx,now = Date.now()){
  const timer = typeof habitTimer !== 'undefined' ? habitTimer : null;
  if(timer && timer.idx === realIdx){
    const start = timer.startedAt;
    const end = start + Math.max(1,timer.targetMs || timer.autoStopMs || 0);
    const elapsedMs = Math.max(0,now - start);
    const totalMs = Math.max(1,end - start);
    const elapsedMin = Math.max(0,Math.floor(elapsedMs / 60000));
    const leftMin = Math.max(0,Math.ceil((end - now) / 60000));
    const pct = Math.min(100,(elapsedMs / totalMs) * 100);
    const auto = timer.completionMode === 'auto';
    const reached = elapsedMs >= totalMs;
    return {
      kind:'timer',
      pct,
      label:auto
        ? `auto · ${Math.max(1,leftMin)}m left`
        : reached
          ? `target reached · ${elapsedMin}m elapsed`
          : `session · ${leftMin}m left`,
      aria:auto
        ? `auto-completing session, ${leftMin} minutes left`
        : reached
          ? `manual session target reached, ${elapsedMin} minutes elapsed`
          : `manual session, ${leftMin} minutes to target`
    };
  }
  if(typeof valueLogMinutes !== 'undefined' && valueLogMinutes != null
    && typeof valueLogIdx !== 'undefined' && valueLogIdx === realIdx){
    return null;
  }
  const win = pendingAutoMarkWindow(h,now);
  if(win){
    const totalMs = Math.max(1,win.end - win.start);
    const elapsedMs = Math.max(0,now - win.start);
    const leftMin = Math.max(0,Math.ceil((win.end - now) / 60000));
    const totalMin = Math.max(1,Math.round(totalMs / 60000));
    const elapsedMin = Math.min(totalMin,Math.max(0,Math.floor(elapsedMs / 60000)));
    const pct = Math.min(100,(elapsedMs / totalMs) * 100);
    return {
      kind:win.doingNow ? 'timer' : 'auto',
      pct,
      label:win.doingNow
        ? (leftMin ? `auto · ${leftMin}m left` : `${elapsedMin}/${totalMin}m`)
        : (leftMin ? `auto in ${leftMin}m` : `${elapsedMin}/${totalMin}m`),
      aria:win.doingNow
        ? `auto-completing session, ${leftMin} minutes left`
        : `auto-complete in ${leftMin} minutes`
    };
  }
  return null;
}

// PURE: home progress bar (no crown) for running timer / pending auto-complete
function cardSessionProgress(h,realIdx,now = Date.now()){
  const state = sessionProgressState(h,realIdx,now);
  if(!state)return '';
  return `<div class="session-progress ${state.kind === 'auto' ? 'is-auto' : 'is-timer'}" data-session-progress data-session-idx="${realIdx}" role="progressbar" aria-label="${escapeHtml(state.aria)}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(state.pct)}">
    <div class="breakable-status-bar session-status-bar" aria-hidden="true">
      <span class="bar-session" style="width:${state.pct}%"></span>
    </div>
    <span class="session-progress-label" aria-hidden="true">${escapeHtml(state.label)}</span>
  </div>`;
}

// RENDER: refresh live session bars without rebuilding the whole list
function updateHomeSessionProgress(now = Date.now()){
  const list = $('list');
  if(!list)return;
  list.querySelectorAll('[data-session-progress]').forEach(el=>{
    const idx = parseInt(el.dataset.sessionIdx,10);
    if(!Number.isFinite(idx))return;
    const h = typeof load === 'function' ? load()[idx] : null;
    if(!h)return;
    const state = sessionProgressState(h,idx,now);
    if(!state){
      // Timer stopped or auto window ended — leave a stub until the next
      // full render restitches the card (trail / no bar).
      el.style.visibility = 'hidden';
      return;
    }
    el.style.visibility = '';
    el.classList.toggle('is-auto',state.kind === 'auto');
    el.classList.toggle('is-timer',state.kind === 'timer');
    el.setAttribute('aria-label',state.aria);
    el.setAttribute('aria-valuenow',String(Math.round(state.pct)));
    const fill = el.querySelector('.bar-session');
    if(fill)fill.style.width = `${state.pct}%`;
    const label = el.querySelector('.session-progress-label');
    if(label)label.textContent = state.label;
  });
}

// PURE: today's agenda timeline rows, shared by the home card pill map and
// the chronological "today" section ordering so both stay in lockstep.
// Travel/wait rows are excluded here — home inserts thin travel cards itself.
let _homeClassicAgendaDay = null;
function homeAgendaRows(data){
  if(data.some(habitHasMultipleDailyOccurrences)){
    const week = buildWeekAgenda(data,sortSettings || loadSortSettings(),1);
    return (week.days[0]?.timeline || []).filter(row=>row.kind === 'fill' || row.kind === 'scheduled');
  }
  if(typeof buildTodayAgenda !== 'function' || typeof buildTodayTimeline !== 'function')return [];
  return buildTodayTimeline(buildTodayAgenda(data,sortSettings || loadSortSettings()))
    .filter(row=>row.kind === 'fill' || row.kind === 'scheduled');
}

// PURE: later assignments need a day label under the combined Coming up header.
function agendaCardTimeLabel(row,now = Date.now()){
  const rowDay = dayStart(row.start);
  const date = new Date(now);
  const tomorrow = new Date(date.getFullYear(),date.getMonth(),date.getDate() + 1).getTime();
  const prefix = rowDay > tomorrow ? `${homeWeekDayLabel({dayBase:rowDay},now)} · ` : '';
  return prefix + compactHomeTime(row.start);
}

// PURE: window status for an agenda lead — anytime / later / now / closing.
// Scheduled rows are handled by the caller. Closing = remaining window is too
// tight for the next session (chunk or full duration), floored at 45 minutes.
function agendaLeadStatus(row,h = null,now = Date.now()){
  const label = agendaCardTimeLabel(row,now);
  const end = row.kind === 'fill' ? compactHomeTime(row.end) : '';
  const chunkMinutes = h?.breakable && row.chunkIndex != null && Number.isFinite(row.chunkMinutes)
    ? Math.round(row.chunkMinutes)
    : null;
  const baseTitle = `on agenda at ${label}${end ? ` to ${end}` : ''}${chunkMinutes != null ? ` · ${chunkMinutes} minutes` : ''}`;
  if(row.kind === 'scheduled'){
    return {cls:'scheduled',icon:'ti-calendar-time',title:`fixed at ${label}`,chunkMinutes};
  }
  const {changes,opens} = agendaStatusChanges(row,h);
  const state = changes.filter(change=>change.at<=now).at(-1)?.state;
  if(state === 'dropping'){
    const dropAt = Number(row.dropAt);
    const mins = Math.max(1,Math.round((dropAt - now) / 60000));
    return {
      cls:'agenda-dropping',
      dropMinutes:mins,
      icon:'ti-clock-exclamation',
      title:`${baseTitle} · dropping in ${mins} min`,
      chunkMinutes
    };
  }
  if(state === 'anytime'){
    return {cls:'agenda-anytime',icon:'ti-clock',title:`${baseTitle} · anytime`,chunkMinutes};
  }
  if(state === 'later'){
    return {
      cls:'agenda-later',
      icon:'ti-hourglass',
      title:`${baseTitle} · starts at ${compactHomeTime(opens)}`,
      chunkMinutes
    };
  }
  if(state === 'closing'){
    return {
      cls:'agenda-closing',
      icon:'ti-alarm',
      title:`${baseTitle} · almost out of time`,
      chunkMinutes
    };
  }
  return {
    cls:'agenda-suggested',
    icon:'ti-sparkles',
    title:`${baseTitle} · good time now`,
    chunkMinutes
  };
}

// PURE: compact right-side agenda marker for a home card
function appointmentStatusPill(row){
  if(!row?.breakableStart && !row?.appointmentConflict)return '';
  const text = [row.appointmentConflict,
    row.appointmentUnplacedMinutes > 0 ? `${compactHomeDuration(row.appointmentUnplacedMinutes)} still not scheduled` : '']
    .filter(Boolean).join(' · ');
  return text ? `<span class="context-pill" title="${escapeHtml(text)}"><i class="ti ti-alert-triangle" aria-hidden="true"></i><span class="context-pill-text">${escapeHtml(text)}</span></span>` : '';
}

function agendaCardPill(row,h = null,now = Date.now(),modeOverride = null){
  if(!row)return '';
  const mode = modeOverride || normalizeAgendaTimeMode(sortSettings && sortSettings.showAgendaTimesOnCards);
  if(mode === 'hide')return '';
  const status = agendaLeadStatus(row,h,now);
  const label = agendaCardTimeLabel(row,now);
  const chunk = status.chunkMinutes != null
    ? ` · ${compactHomeDuration(status.chunkMinutes)}`
    : '';
  const timeHtml = mode === 'icon' ? '' : `<span>${escapeHtml(label)}${escapeHtml(chunk)}</span>`;
  const warning = status.dropMinutes && mode !== 'icon'
    ? `<small>Drops in ${status.dropMinutes}m</small>` : '';
  const cls = `${status.cls}${mode === 'icon' ? ' icon-only' : ''}`;
  return `<span class="context-pill agenda-lead ${cls}" title="${escapeHtml(status.title)}"><i class="ti ${status.icon}" aria-hidden="true"></i>${timeHtml}${warning}</span>`;
}

function timelineCardCopyHtml(titleHtml,subHtml,weatherHtml){
  return `<span class="timeline-card-copy"><span class="timeline-card-title-row"><b>${titleHtml}</b>${weatherHtml || ''}</span><small>${subHtml}</small></span>`;
}

// PURE: compact forecast metadata for the exact scheduled interval. Opted-in
// cards show condition + feels-like temperature (+ wet signal); weather-guided
// cards keep their personalized exception marker even when card weather is off.
function weatherCardPill(row,h = null){
  if(!row || !h)return '';
  const settings=sortSettings || loadSortSettings();
  const assessment=typeof weatherStatusForRow === 'function'
    ? weatherStatusForRow(h,row,settings) : null;
  const status = assessment?.status || 'unknown';
  const minimal = typeof isMinimalMode === 'function' ? isMinimalMode() : Boolean(sortSettings?.minimalMode);
  if(!minimal){
    const show=weatherItemShowsAmbient(h);
    const warns=!show && weatherEventWarns(h,row,settings);
    if(show || warns){
      const at=warns ? row.locationId : weatherDisplayLocationId(h,row);
      const options={assessment,interactive:true,hid:h.hid || ''};
      const period=weatherPeriodPillHtml(row.start,row.end,settings,{...options,locationId:at})
        || (warns ? weatherPeriodPillHtml(row.start,row.end,settings,options) : '');
      if(period)return period;
    }
  }
  if(assessment?.guidance?.source==='location')return '';
  if(!assessment || (minimal && status !== 'caution' && status !== 'blocked' && status !== 'override'))return '';
  const icon = typeof weatherConditionIcon === 'function' ? weatherConditionIcon(status) : 'ti-cloud';
  const dayBase=typeof dayStart==='function' ? dayStart(row.start) : row.start;
  return `<button type="button" class="context-pill weather-pill icon-only ${status}" data-weather-info="${escapeHtml(assessment.summary)}" data-weather-day="${dayBase}" data-weather-hid="${escapeHtml(h.hid || '')}" title="${escapeHtml(assessment.summary)}" aria-label="${escapeHtml(assessment.summary)}"><i class="ti ${icon}" aria-hidden="true"></i></button>`;
}

// PURE: the former score ring as a compact, readable metadata pill.
function cardStatusPill(score,tone,cue,accent){
  const value = Number.isFinite(score) ? `${Math.round(score)}%` : 'new';
  return `<span class="context-pill status-pill ${escapeHtml(tone || '')}" style="--status-color:${accent};" title="${escapeHtml(cue || 'status')}"><i class="ti ti-circle-filled" aria-hidden="true"></i>${escapeHtml(value)}</span>`;
}

function targetDayForEarly(h){
  if(h.type === 'task'){
    const when = taskWhen(h);
    return when === null ? null : dayStart(when);
  }
  const plan = nextPlannedLog(h);
  if(plan)return dayStart(plan);
  if(h.lastLog === null)return nextEligibleDate(h,Date.now());
  const target = Math.max(MIN_RHYTHM_DAYS,Number(h.target) || 7);
  const rawTarget = offsetCalendarDay(h.lastLog,Math.floor(target)) + (target % 1) * 86400000;
  if(!hasDaySchedule(h))return rawTarget;
  return nextEligibleDate(h,rawTarget) || rawTarget;
}

function nextPreferredOnOrAfter(h,fromTs,limitTs){
  if(!hasPreferredDays(h))return null;
  for(let ts = dayStart(fromTs);ts <= limitTs;ts = offsetCalendarDay(ts,1)){
    if((!hasDaySchedule(h) || isDateEligibleForHabit(h,ts)) && isPreferredDay(h,ts))return ts;
  }
  return null;
}

function dayPressure(data,key,settings,skipIdx = -1){
  const capacity = effectiveAvailabilityMinutes(key,settings);
  let load = 0;
  data.forEach((h,i)=>{
    if(i === skipIdx || (h.type === 'task' && h.lastLog !== null))return;
    const duration = clampDuration(h.durationMinutes);
    if(h.type === 'task' && h.eventTime !== null && dateKey(h.eventTime) === key){
      load += duration;
      return;
    }
    normalizeLogs(h.logs).forEach(log=>{
      if(isPlanLog(log) && dateKey(logTime(log)) === key)load += duration;
    });
    if(h.type === 'task' && h.eventTime === null && h.dueDate !== null && dateKey(h.dueDate) === key){
      load += duration;
    }
  });
  return {capacity,load,remaining:capacity - load,busy:capacity > 0 ? load / capacity : 1};
}

function canDoEarlyToday(h,targetTs){
  if(isOpportunityHabit(h))return false;
  const today = dayStart(Date.now());
  if(!targetTs || targetTs <= today)return false;
  if(hasDaySchedule(h) && !isDateEligibleForHabit(h,today))return false;
  if(h.type === 'task'){
    const ready = taskReadyDate(h);
    return ready !== null && today >= dayStart(ready);
  }
  if(h.lastLog === null)return true;
  const flex = habitEarlyWindowDays(h);
  if(flex <= 0)return false;
  return today >= offsetCalendarDay(targetTs,-flex);
}

function earlyReason(data,i,settings){
  if(isLocalAppointment(data[i]))return null;
  const h = data[i];
  if(isOpportunityHabit(h))return '';
  if(!h || h.type === 'zero' || (h.type === 'task' && h.lastLog !== null))return '';
  if(todayCategory(h,settings) !== 2)return '';
  const target = targetDayForEarly(h);
  if(!canDoEarlyToday(h,target))return '';

  // Schedule-link pull: a same-day OR partner is due/committed today.
  const todayBase = dayStart(Date.now());
  const sameDayLinks = typeof sameDayScheduleLinks === 'function'
    ? sameDayScheduleLinks(h)
    : (typeof normalizeScheduleLinks === 'function'
      ? normalizeScheduleLinks(h.scheduleLinks,h.hid).filter(l=>l && l.requireSameDay)
      : []);
  if(sameDayLinks.length){
    for(const link of sameDayLinks){
      const anchor = data.find(item=>item && item.hid === link.anchorHid);
      if(!anchor)continue;
      const committed = typeof scheduleAnchorCommitForDay === 'function'
        && scheduleAnchorCommitForDay(link.anchorHid,todayBase,data);
      // Partner must still be doable today — a linked Haircut that no longer
      // fits remaining open time must not pull Shower onto the agenda alone.
      const anchorDoable = typeof windowStillDoableToday !== 'function'
        || windowStillDoableToday(anchor);
      const anchorDue = anchorDoable && (
        includeInTodayAgenda(anchor,settings)
        || (typeof isWeekCandidate === 'function'
          && isWeekCandidate(anchor,settings,todayBase,new Date(todayBase).getDay()))
      );
      if(!committed && !anchorDue)continue;
      const name = (anchor.name || 'linked habit').slice(0,40);
      if(link.direction === 'before')return `before ${name}`;
      if(link.direction === 'after')return `after ${name}`;
      return `with ${name}`;
    }
  }
  // Reverse: I am the anchor for someone else's same-day link (Juma after Shower).
  for(const other of data){
    if(!other || other.hid === h.hid)continue;
    const links = typeof sameDayScheduleLinks === 'function'
      ? sameDayScheduleLinks(other)
      : (typeof normalizeScheduleLinks === 'function'
        ? normalizeScheduleLinks(other.scheduleLinks,other.hid).filter(l=>l && l.requireSameDay)
        : []);
    const hit = links.find(l=>l && l.anchorHid === h.hid);
    if(!hit)continue;
    const otherDoable = typeof windowStillDoableToday !== 'function'
      || windowStillDoableToday(other);
    const otherDue = otherDoable && (
      includeInTodayAgenda(other,settings)
      || (typeof isWeekCandidate === 'function'
        && isWeekCandidate(other,settings,todayBase,new Date(todayBase).getDay()))
    );
    if(!otherDue && !(typeof scheduleAnchorCommitForDay === 'function'
      && scheduleAnchorCommitForDay(other.hid,todayBase,data)))continue;
    const name = (other.name || 'linked habit').slice(0,40);
    if(hit.direction === 'after')return `before ${name}`;
    if(hit.direction === 'before')return `after ${name}`;
    return `with ${name}`;
  }

  const preferred = nextPreferredOnOrAfter(h,Date.now(),target);
  const pressureDay = preferred || target;
  if(!pressureDay)return '';
  const pressure = dayPressure(data,dateKey(pressureDay),settings,i);
  const duration = clampDuration(h.durationMinutes);
  const targetLabel = preferred ? 'preferred day' : 'usual day';
  if(pressure.capacity <= 0)return `${targetLabel} is packed`;
  if(pressure.remaining < duration)return `${targetLabel} needs ${duration - pressure.remaining}m more open`;
  if(pressure.busy >= 0.75)return `${targetLabel} is packed`;
  return '';
}

function homeEarlyMap(data,settings){
  // Readiness can change as today's clock crosses a window even when no data
  // revision changes. Keep same-minute presentation renders cheap, but never
  // reuse a pre-window/real-clock answer after the minute has moved.
  const key = `${homePlannerDirtyKey(data)}|${Math.floor(Date.now() / 60000)}`;
  if(_homeEarlyMapCache.key === key && _homeEarlyMapCache.map)return _homeEarlyMapCache.map;
  const map = new Map();
  data.forEach((_,i)=>{
    const reason = earlyReason(data,i,settings);
    if(reason)map.set(i,reason);
  });
  _homeEarlyMapCache = {key,map};
  return map;
}

function earlyCardPill(reason){
  if(!reason)return '';
  return `<span class="context-pill agenda-suggested" title="${escapeHtml(reason)}"><i class="ti ti-arrow-forward-up" aria-hidden="true"></i>early</span>`;
}

// RENDER: thin travel card between home list items (same surface as today).
// When fromId is CURRENT_COORD_ID the edge is computed from the live GPS coord
// via travelFromCurrent() (movement-thresholded cache). A live-GPS leg can't
// open the editor — an override anchored to an ephemeral coord would be stale
// on the next GPS tick — but its destination is a real saved place, so a tap
// opens directions from "here" in maps. Native legs also expose the destination's
// reminders in the editor, with duration editing disabled. Saved-place legs keep
// tap-to-edit; directions are available in the travel editor.
function appendHomeTravelCard(list,fromId,toId,startTs,destination=null,dayKey=null,lateMinutes=0){
  if(!list || !fromId || !toId || fromId === toId)return;
  const fromCurrent = fromId === CURRENT_COORD_ID;
  const to = typeof locationById === 'function' ? locationById(toId) : null;
  const mode = normalizeTravelMode((sortSettings || {}).defaultTravelMode);
  let edge, fromName, edited;
  if(fromCurrent){
    const here = typeof currentCoordLocation === 'function' ? currentCoordLocation() : null;
    edge = (here && to && typeof travelFromCurrent === 'function')
      ? travelFromCurrent(to,mode)
      : { seconds:0, metres:0, provider:'none' };
    fromName = 'here';
    edited = false;
  }else{
    const from = typeof locationById === 'function' ? locationById(fromId) : null;
    edge = (from && to && typeof travelBetween === 'function')
      ? travelBetween(from,to,mode)
      : { seconds:0 };
    fromName = from ? from.name : 'here';
    edited = typeof isManualTravelEdge === 'function' && isManualTravelEdge(edge);
  }
  const mins = Math.max(1,Math.round((edge.seconds || 0) / 60));
  const toName = to ? to.name : 'next';
  const late = lateMinutes > 0;
  const lateText = late ? `Arrives ${compactHomeDuration(lateMinutes)} late` : '';
  const depart = late ? `${lateText} · ` : startTs ? `leave by ${compactHomeTime(startTs)} · ` : '';
  const weather = sortSettings?.showWeatherOnTravel && typeof weatherPeriodPillHtml==='function'
    ? weatherPeriodPillHtml(startTs,startTs+mins*60000,sortSettings,{locationId:toId,className:'travel-weather-pill'}) : '';
  const travelEl = document.createElement('button');
  travelEl.type = 'button';
  travelEl.className = `travel-card${edited ? ' is-edited' : ''}${fromCurrent ? ' is-from-current' : ''}${late ? ' is-late' : ''}`;
  travelEl.dataset.travelFrom = fromId;
  travelEl.dataset.travelTo = toId;
  if(Number.isFinite(startTs))travelEl.dataset.agendaStart = String(Math.round(startTs / 60000));
  travelEl.setAttribute('aria-label',`travel time ${fromName} to ${toName}${late ? `, ${lateText}` : ''}`);
  travelEl.innerHTML = `<span class="timeline-card-icon"><i class="ti ${late ? 'ti-alert-triangle' : 'ti-route'}" aria-hidden="true"></i></span>${timelineCardCopyHtml(`${compactHomeDuration(mins)} travel`,`${depart}${escapeHtml(fromName)} → ${escapeHtml(toName)}`,weather)}${edited ? '<i class="ti ti-pencil travel-edit-mark" aria-label="custom time"></i>' : ''}${fromCurrent ? '' : '<i class="ti ti-chevron-right timeline-card-chevron" aria-hidden="true"></i>'}`;
  const weatherLabel=travelEl.querySelector('.weather-period-pill')?.getAttribute('aria-label');
  if(weatherLabel)travelEl.setAttribute('aria-label',`travel time ${fromName} to ${toName}${late ? `, ${lateText}` : ''}, ${weatherLabel}`);
  list.appendChild(travelEl);
  const go = ()=>openTravelLegInMaps(toId);
  // Saved-place legs open the editor immediately. A live-GPS leg has an
  // ephemeral origin: native opens reminders, while the PWA opens directions.
  if(fromCurrent && !(window.TingsNative?.isNative && destination)){
    bindTap(travelEl, go);
  }else{
    bindTap(travelEl, ()=>openTravelEditSheet(fromId,toId,startTs,destination,dayKey));
  }
}

// Module state: which consecutive blocked groups are expanded on the home list.
const expandedBlockedGroups = new Set();

// PURE: full cards show busy blocks and travel for every displayed day.
function homeExtraRowVisible(){
  return !(typeof isMinimalMode === 'function' ? isMinimalMode() : Boolean(sortSettings?.minimalMode));
}

// RENDER: a travel leg always uses the card surface.
function appendHomeExtraTravel(list,fromId,toId,startTs,destination=null,dayKey=null,lateMinutes=0){
  appendHomeTravelCard(list,fromId,toId,startTs,destination,dayKey,lateMinutes);
}

// PURE: leave-by for a saved→saved (or here→saved) home travel card.
// destStart − travel, floored at now so the card never shows a past depart.
function homeTravelLeaveByMs(fromId,toId,destStart){
  if(!Number.isFinite(destStart))return Date.now();
  const mode = normalizeTravelMode((sortSettings || {}).defaultTravelMode);
  let seconds = 0;
  if(fromId === CURRENT_COORD_ID){
    const here = typeof currentCoordLocation === 'function' ? currentCoordLocation() : null;
    const to = typeof locationById === 'function' ? locationById(toId) : null;
    if(here && to && typeof travelFromCurrent === 'function'){
      seconds = Number(travelFromCurrent(to,mode).seconds) || 0;
    }
  }else{
    const from = typeof locationById === 'function' ? locationById(fromId) : null;
    const to = typeof locationById === 'function' ? locationById(toId) : null;
    if(from && to && typeof travelBetween === 'function'){
      seconds = Number(travelBetween(from,to,mode).seconds) || 0;
    }
  }
  return Math.max(destStart - seconds * 1000, Date.now());
}

// RENDER: blocked-time card on home — tap cancels this instance for today.
let blockedCardActivationLocked = false;
let blockedCardActivationTimer = null;
function lockBlockedCardActivation(ms = 180){
  blockedCardActivationLocked = true;
  clearTimeout(blockedCardActivationTimer);
  blockedCardActivationTimer = setTimeout(()=>{blockedCardActivationLocked = false;},ms);
}
function appendHomeBlockedCard(list,row){
  if(!list || !row)return;
  const loc = row.locationId && typeof locationById === 'function' ? locationById(row.locationId) : null;
  const start = compactHomeTime(row.start);
  const end = compactHomeTime(row.end);
  const place = loc ? ` · ${loc.name}` : '';
  const weather = sortSettings?.showWeatherOnBusyTimes && typeof weatherPeriodPillHtml==='function'
    ? weatherPeriodPillHtml(row.start,row.end,sortSettings,{locationId:row.locationId || null,className:'blocked-weather-pill'}) : '';
  // Tap opens the per-instance editor; the X frees this occurrence for today.
  const el = document.createElement('div');
  el.className = 'blocked-card';
  el.dataset.blockedDay = dateKey(row.start);
  el.dataset.blockedStart = String(row.start);
  el.tabIndex = 0;
  el.setAttribute('role','button');
  el.setAttribute('aria-label',`${row.label || 'blocked'} ${start} to ${end}${place}`);
  el.innerHTML = `<span class="timeline-card-icon"><i class="ti ti-lock" aria-hidden="true"></i></span>${timelineCardCopyHtml(escapeHtml(row.label || 'blocked'),`${escapeHtml(start)}–${escapeHtml(end)}${escapeHtml(place)}`,weather)}<i class="ti ti-chevron-right timeline-card-chevron" aria-hidden="true"></i><button type="button" class="blocked-cancel-mark" aria-label="clear ${escapeHtml(row.label || 'blocked') || 'block'} for today"><i class="ti ti-x" aria-hidden="true"></i></button>`;
  const weatherLabel=el.querySelector('.weather-period-pill')?.getAttribute('aria-label');
  if(weatherLabel)el.setAttribute('aria-label',`${row.label || 'blocked'} ${start} to ${end}${place}, ${weatherLabel}`);
  const xBtn = el.querySelector('.blocked-cancel-mark');
  if(xBtn){
    bindTap(xBtn,()=>{
      if(!xBtn.isConnected)return;
      cancelHomeBlockedRow(row);
    },{stop:true});
  }
  bindTap(el,()=>{
    if(blockedCardActivationLocked)return;
    if(typeof openBlockEditSheet === 'function')openBlockEditSheet(row);
  },{ignoreSelector:'.blocked-cancel-mark'});
  el.addEventListener('keydown',e=>{
    if((e.key === 'Enter' || e.key === ' ') && !e.target.closest('.blocked-cancel-mark')){
      e.preventDefault();
      if(!blockedCardActivationLocked && typeof openBlockEditSheet === 'function')openBlockEditSheet(row);
    }
  });
  list.appendChild(el);
}

/** HANDLER: cancel one blocked instance for its day and refresh, with undo. */
function cancelHomeBlockedRow(row){
  if(!row)return;
  lockBlockedCardActivation();
  const dayKey = dateKey(row.start);
  const startMin = row.blockStartMin != null ? row.blockStartMin : (row.startMin != null ? row.startMin : Math.round(dayMinute(dayStart(row.start),row.start)));
  const endMin = row.blockEndMin != null ? row.blockEndMin : (row.endMin != null ? row.endMin : Math.round(dayMinute(dayStart(row.start),row.end)));
  cancelBlockedInstance(dayKey,row.label,startMin,endMin);
  // Overnight blocks (end <= start) wrap past midnight: their full minute span
  // is (1440 − start + end), and cancelling the signature frees BOTH halves of
  // the day's interval at once. Plain `end − start` would go negative here and
  // wrongly *subtract* from the day's capacity.
  const effectiveStart = row.effectiveBlockStartMin != null ? row.effectiveBlockStartMin : startMin;
  const effectiveEnd = row.effectiveBlockEndMin != null ? row.effectiveBlockEndMin : endMin;
  const freedMin = typeof blockDurationMinutes === 'function'
    ? blockDurationMinutes(effectiveStart,effectiveEnd)
    : (effectiveEnd > effectiveStart ? effectiveEnd - effectiveStart : (1440 - effectiveStart) + effectiveEnd);
  const s = loadSortSettings();
  const overrides = normalizeAvailabilityOverrides(s.availabilityOverrides);
  const current = effectiveAvailabilityMinutes(dayKey,s);
  overrides[dayKey] = Math.max(0,current + freedMin);
  saveSortSettings({...s,availabilityOverrides:overrides});
  // Keep the solved fill placements mounted, but rebuild presentation-only
  // rows from the newly saved block settings immediately. Otherwise the old
  // cancelled X remains actionable until the replacement solve completes and
  // a quick second tap can free the same block twice.
  if(typeof renderHomePresentationOnly === 'function')renderHomePresentationOnly();
  if(typeof render === 'function')render();
  showActionToast(`Freed ${row.label || 'blocked'} for today`,{
    type:'restore-blocked',
    dayKey,label:row.label,startMin,endMin,freedMin,
    undoLabel:'undo'
  });
}

// RENDER: one card for a run of consecutive blocked times. Tap expands to the
// individual rows (and tap again collapses) so week-home stays quieter.
function appendHomeBlockedGroup(list,blocks,groupKey){
  if(!list || !blocks || !blocks.length)return;
  if(blocks.length === 1){
    appendHomeBlockedCard(list,blocks[0]);
    return;
  }
  const expanded = expandedBlockedGroups.has(groupKey);
  const start = compactHomeTime(blocks[0].start);
  const end = compactHomeTime(blocks[blocks.length - 1].end);
  const labels = blocks.map(b => b.label || 'blocked').filter(Boolean);
  const summary = labels.length <= 3
    ? labels.join(', ')
    : `${labels.slice(0,2).join(', ')} +${labels.length - 2}`;
  const sharedLocation=blocks.every(block=>block.locationId===(blocks[0].locationId || null))
    ? (blocks[0].locationId || null) : null;
  const weather = sortSettings?.showWeatherOnBusyTimes && typeof weatherPeriodPillHtml==='function'
    ? weatherPeriodPillHtml(blocks[0].start,blocks[blocks.length-1].end,sortSettings,{locationId:sharedLocation,className:'blocked-weather-pill'}) : '';
  const wrap = document.createElement('div');
  wrap.className = `blocked-group${expanded ? ' is-expanded' : ''}`;
  wrap.dataset.blockedGroup = groupKey;

  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'blocked-card blocked-card-merge';
  toggle.setAttribute('aria-expanded',String(expanded));
  toggle.setAttribute(
    'aria-label',
    expanded
      ? `collapse ${blocks.length} busy times`
      : `${blocks.length} busy times ${start} to ${end}, tap to expand`
  );
  toggle.innerHTML = `<span class="timeline-card-icon"><i class="ti ti-lock" aria-hidden="true"></i></span>${timelineCardCopyHtml(`${blocks.length} busy times`,`${escapeHtml(summary)} · ${escapeHtml(start)}–${escapeHtml(end)}`,weather)}<i class="ti ${expanded ? 'ti-chevron-up' : 'ti-chevron-down'} blocked-card-chevron" aria-hidden="true"></i>`;
  const weatherLabel=toggle.querySelector('.weather-period-pill')?.getAttribute('aria-label');
  if(weatherLabel)toggle.setAttribute('aria-label',`${toggle.getAttribute('aria-label')}, ${weatherLabel}`);
  bindTap(toggle,()=>{
    lockBlockedCardActivation();
    if(expandedBlockedGroups.has(groupKey))expandedBlockedGroups.delete(groupKey);
    else expandedBlockedGroups.add(groupKey);
    if(typeof renderHomePresentationOnly === 'function')renderHomePresentationOnly();
    else if(typeof render === 'function')render();
  });
  wrap.appendChild(toggle);

  if(expanded){
    const detail = document.createElement('div');
    detail.className = 'blocked-group-detail';
    blocks.forEach(row => appendHomeBlockedCard(detail,row));
    wrap.appendChild(detail);
  }
  list.appendChild(wrap);
}

// PURE: walk a day sequence and fold back-to-back blocked rows into groups.
function consumeBlockedRun(seq,startIdx){
  const blocks = [];
  let i = startIdx;
  while(i < seq.length && seq[i].kind === 'blocked'){
    blocks.push(seq[i]);
    i += 1;
  }
  return {blocks,nextIdx:i};
}

function capacityMinutesLabel(value){
  const minutes = Math.max(0,Math.round(Number(value) || 0));
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if(!hours)return `${rest}m`;
  if(!rest)return `${hours}h`;
  return `${hours}h ${rest}m`;
}

function capacityTimeLabel(value){
  return new Date(value).toLocaleTimeString(undefined,{hour:'numeric',minute:'2-digit'});
}

function plannerTraceScoreSummary(item){
  if(!item)return '';
  const parts = [];
  if(Number.isFinite(item.optimizerWeight)){
    parts.push(`optimizer option ${item.optimizerWeight.toFixed(3)} (higher wins)`);
  }
  if(Number.isFinite(item.optimizerCandidateWeight)){
    parts.push(`candidate ${item.optimizerCandidateWeight.toFixed(2)}`);
  }
  if(Number.isFinite(item.optimizerDelayMinutes)){
    parts.push(`option delay ${Math.round(item.optimizerDelayMinutes)}m`);
  }
  if(Number.isFinite(item.score)){
    parts.push(`fit-generator cost ${item.score.toFixed(2)} (lower wins)`);
  }
  const t = item.scoreTerms;
  if(t){
    const travelMin = Math.round((Number(t.travelSeconds) || 0) / 60);
    const delayMin = Math.round(Number(t.asapDelayMin) || 0);
    const scarceMin = Math.round((Number(t.scarceOverlapMs) || 0) / 60000);
    const pref = Math.round(Number(t.preferencePenalty) || 0);
    const weather = Math.round(Number(t.weatherPenalty) || 0);
    const order = Math.round(Number(t.orderPenalty) || 0);
    parts.push(`fit signals: travel ${travelMin}m, local delay ${delayMin}m, scarce overlap ${scarceMin}m, preference ${pref}, weather ${weather}, order ${order}`);
  }
  return parts.join(' / ');
}

// Last opened audit — kept so copy/export work without rebuilding the sheet.
let _dayCapacityReport = null;
let _dayCapacityTitle = '';
let _dayCapacitySub = '';

// The gap count alone cannot say whether every obligation was placed.
function capacityAuditSummary(report){
  const auditHeadline = report.criticalMissCount > 0
    ? `${report.criticalMissCount} critical placement miss${report.criticalMissCount === 1 ? '' : 'es'}`
    : report.missedOpportunityCount > 0
    ? `${report.missedOpportunityCount} usable gap${report.missedOpportunityCount === 1 ? '' : 's'} missed`
    : report.singleShiftCount
    ? `${report.singleShiftCount} item${report.singleShiftCount === 1 ? '' : 's'} could fit by rearranging work`
    : report.unplacedItems.length > report.intentionalDeferralCount
    ? report.unplacedItems.length+' item'+(report.unplacedItems.length===1 ? '' : 's')+' not fully placed'
    : report.intentionalDeferralCount > 0
    ? `no misses · ${report.intentionalDeferralCount} intentional weather deferral${report.intentionalDeferralCount === 1 ? '' : 's'}`
    : 'no unexplained placement gaps';
  const auditDetail = report.partnerGapCount
    ? 'Some gaps need a linked partner. See the remaining gap audit for details'
    : report.criticalMissCount > 0
    ? 'due or linked work can be inserted today without moving any committed row'
    : report.missedOpportunityCount > 0
    ? 'eligible work still fits under the scheduler\'s current constraints'
    : report.singleShiftCount
    ? 'See unplaced items for the suggested time changes'
    : (report.budgetCappedGapCount > 0
      ? `${report.budgetCappedGapCount} open gap${report.budgetCappedGapCount === 1 ? '' : 's'} left by the agenda budget cap`
      : (report.intentionalDeferralCount > 0
        ? 'the open gap is usable, but the rolling weekly plan chose a better forecast while preserving the rhythm quota'
        : report.unplacedItems.length ? 'See unplaced items for closed windows and other constraints' : 'All eligible work is on the agenda'));
  return {auditHeadline,auditDetail};
}

function capacityCoverageLabel(report){
  const pct = Math.round((report.eligibleCoverage || 0)*100);
  return (report.unplacedItems.length ? Math.min(99,pct) : pct)+'%';
}

function formatDayCapacityScorecardText(report,title = '',sub = ''){
  if(!report)return '';
  const lines = [];
  const push = (s = '')=>lines.push(s);
  const pct = n=>`${Math.round((Number(n) || 0) * 100)}%`;
  const dayLabel = title || (report.isToday
    ? 'today'
    : new Date(report.dayBase).toLocaleDateString(undefined,{weekday:'long',month:'short',day:'numeric'}).toLowerCase());
  push(dayLabel);
  if(sub)push(sub);
  if(report.sharedDisplay && typeof formatSharedDisplayAuditText === 'function'){
    push('');
    push(formatSharedDisplayAuditText(report.sharedDisplay).trim());
  }
  if(report.plannerIsPreview){
    push('FAST PREVIEW — optimizer is still running; placements and totals may change');
  }
  push('');
  push('ELIGIBLE WORK');
  push(capacityMinutesLabel(report.outstandingLoad));
  push(`${report.eligibleCount} candidate${report.eligibleCount === 1 ? '' : 's'}`);
  push('WORK PLACED');
  push(capacityMinutesLabel(report.placedLoadMinutes));
  push(`${capacityCoverageLabel(report)} of eligible work`);
  push(report.plannerIsPreview ? 'BUDGET USED / PREVIEW' : 'BUDGET USED');
  push(pct(report.budgetUtilization));
  push(`${capacityMinutesLabel(report.agendaUsedMinutes)} of ${capacityMinutesLabel(report.agendaBudgetMinutes)}`);
  push('MISSED GAPS');
  push(String(report.missedOpportunityCount));
  push(`${capacityMinutesLabel(report.largestGapMinutes)} largest open gap`);
  push('PLACEMENT AUDIT');
  const {auditHeadline,auditDetail} = capacityAuditSummary(report);
  push(auditHeadline);
  push(auditDetail);
  push('');
  push(`open scheduler time\n${capacityMinutesLabel(report.schedulerOpenMinutes)}`);
  push(`budget remaining\n${capacityMinutesLabel(report.placementBudgetRemaining)}`);
  push(`scheduled events\n${capacityMinutesLabel(report.scheduledMinutes)}`);
  push(`travel committed\n${capacityMinutesLabel(report.travelMinutes)}`);
  push('');
  push('SOLVE & ROUTE DIAGNOSTICS');
  push(`visible snapshot ${report.plannerSolveStatus || (report.plannerIsPreview ? 'fast preview' : 'fast')}`);
  push(`runtime ${report.plannerRuntimeState || 'not recorded'}${report.plannerIsRunning ? ' (running)' : ''}`);
  if(report.plannerRuntimeDetail)push(report.plannerRuntimeDetail);
  push(`background refinement ${report.plannerWasRefined ? 'incorporated' : (report.plannerIsRunning && report.plannerRuntimeState === 'refining' ? 'in progress' : 'not incorporated')}`);
  if(report.plannerDiagnostics){
    push(`Solve ${Math.round(Number(report.plannerDiagnostics.solveDurationMs) || 0)}ms; requested refinement ${report.plannerDiagnostics.requestedRefinement ? 'yes' : 'no'}`);
    for(const solve of report.plannerDiagnostics.daySolves || []){
      const detail = [
        solve.selectionStatus ? `selection ${solve.selectionStatus}` : '',
        solve.routePolishStatus ? `route polish ${solve.routePolishStatus}${solve.routePolishApplied ? ' applied' : ''}` : '',
        Number.isFinite(Number(solve.candidateCount)) ? `${solve.candidateCount} candidates` : '',
        Number.isFinite(Number(solve.optionCount)) ? `${solve.optionCount} options` : '',
        Number.isFinite(Number(solve.routeTermCount)) ? `${solve.routeTermCount} route terms` : '',
        solve.reason || ''
      ].filter(Boolean).join('; ');
      push(`${solve.dayKey || 'day'} ${solve.phase || 'solve'} ${solve.status || 'unknown'} in ${Math.round(Number(solve.elapsedMs) || 0)}ms${detail ? `; ${detail}` : ''}`);
    }
  }
  push(`route legs ${(report.routeLegs || []).length}`);
  for(const leg of report.routeLegs || [])push(`${leg.from} -> ${leg.to} ${capacityMinutesLabel(leg.minutes)}`);
  push(`location runs ${(report.routeLocationSequence || []).join(' -> ') || 'none'}`);
  push(`revisited locations ${(report.routeRevisitedLocations || []).join(', ') || 'none'}`);
  push('');
  push('HOME AGENDA OUTPUT');
  push(String(report.agendaRows.length));
  for(const row of report.agendaRows){
    push(`${capacityTimeLabel(row.start)}`);
    push(`${capacityTimeLabel(row.end)}`);
    push(row.name);
    push(`${capacityMinutesLabel(row.minutes).toUpperCase()} / ${String(row.kind).toUpperCase()}`);
  }
  if(report.hiddenAgendaRowCount){
    push(`${report.hiddenAgendaRowCount} scheduler placement${report.hiddenAgendaRowCount === 1 ? '' : 's'} not shown because of the current pin or filter view.`);
  }
  push('');
  push('PLANNER DECISION TRACE');
  push(`${(report.plannerTrace || []).length} decisions`);
  push(`engine ${report.plannerEngine || 'planner'}`);
  if(report.plannerIsPreview){
    push('snapshot status fast preview; the optimizer may replace these placements when ready');
  }
  push('generated on demand when this audit opened; no continuous solver log');
  push('earliest clock fit ignores location, travel, ordering, budget, and cross-item objective');
  for(const item of report.plannerTrace || []){
    push('');
    push(`${String(item.status).toUpperCase()} / ${item.name}`);
    push(`selected ${item.selected}`);
    if(item.earliestClockFit != null){
      push(`earliest clock-only fit ${capacityTimeLabel(item.earliestClockFit)}`);
    }
    push(`engine ${item.engine}`);
    push(`decision ${item.decision}`);
    for(const input of item.inputs || [])push(`input ${input}`);
    const score = plannerTraceScoreSummary(item);
    if(score)push(`score ${score}`);
  }
  push('');
  push('REMAINING GAP AUDIT');
  push(String(report.placementGaps.length));
  const gapLabels = {
    missed:'COULD PLACE',
    'critical-miss':'CRITICAL MISS',
    'weather-deferred':'WEATHER DEFERRED',
    'assigned-elsewhere':'PLACED ELSEWHERE',
    'budget-capped':'BUDGET CAPPED',
    'no-fit':'NO STATIC FIT'
  };
  for(const gap of report.placementGaps){
    push(`${capacityTimeLabel(gap.start)}-${capacityTimeLabel(gap.end)}`);
    push(capacityMinutesLabel(gap.minutes));
    push(gapLabels[gap.status] || String(gap.status).toUpperCase());
    push(gap.explanation || '');
  }
  push('');
  push('CAPACITY CONTEXT');
  push(`clock ${capacityMinutesLabel(report.totalCapacity)}`);
  push(`blocked ${capacityMinutesLabel(report.blockedMinutes)}`);
  push(`net ${capacityMinutesLabel(report.netAvailable)}`);
  for(const block of report.blockedBreakdown || []){
    push(`${block.label} ${capacityMinutesLabel(block.minutes)}`);
  }
  push('');
  push('UNPLACED ITEMS');
  push(String(report.unplacedItems.length));
  for(const item of report.unplacedItems){
    push(item.name);
    push(`${PRIORITY_LABELS[item.priority] || `P${item.priority}`} / ${String(item.type).toUpperCase()}`);
    push(`${capacityMinutesLabel(item.remainingMinutes)} unplaced${item.placedMinutes ? ` / ${capacityMinutesLabel(item.placedMinutes)} placed` : ''}`);
    const reasonBits = [item.reason,item.window].filter(Boolean);
    if(reasonBits.length)push(reasonBits.join(' / '));
  }
  return lines.join('\n').trim() + '\n';
}

async function copyTextToClipboard(text){
  if(!text)return false;
  try{
    if(navigator.clipboard && typeof navigator.clipboard.writeText === 'function'){
      await navigator.clipboard.writeText(text);
      return true;
    }
  }catch(_){ /* fall through */ }
  try{
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly','');
    ta.style.position = 'fixed';
    ta.style.top = '0';
    ta.style.left = '0';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return !!ok;
  }catch(_){
    return false;
  }
}

function weekPlacementsExportFilename(week,now = Date.now()){
  const days = week && Array.isArray(week.days) ? week.days : [];
  const start = days[0] && days[0].dayBase != null ? dateKey(days[0].dayBase) : dateKey(now);
  const end = days.length && days[days.length - 1].dayBase != null
    ? dateKey(days[days.length - 1].dayBase)
    : start;
  return start === end
    ? `tings-week-placements-${start}.txt`
    : `tings-week-placements-${start}_to_${end}.txt`;
}

// PURE: resolve the week snapshot used for placement export. Cache only —
// never rebuild a week on the UI thread.
function weekSnapshotForExport(now = Date.now()){
  if(_homeRenderedWeek && Array.isArray(_homeRenderedWeek.days) && _homeRenderedWeek.days.length){
    return _homeRenderedWeek;
  }
  if(typeof cachedOverviewWeek === 'function'){
    try{
      const week = cachedOverviewWeek(typeof load === 'function' ? load() : []);
      if(week && Array.isArray(week.days) && week.days.length)return week;
    }catch(_){ /* fall through */ }
  }
  return null;
}

// PURE: compact week placement dump — day headers + timed rows only.
// Meant for pasting into chat as scheduler context (not the full day audit).
function formatWeekPlacementsText(week,now = Date.now()){
  if(!week || !Array.isArray(week.days) || !week.days.length)return '';
  const data = typeof load === 'function' ? load() : [];
  const lines = [];
  const push = (s = '')=>lines.push(s);
  const first = week.days[0];
  const last = week.days[week.days.length - 1];
  const rangeLabel = (()=>{
    const a = new Date(first.dayBase).toLocaleDateString(undefined,{weekday:'short',month:'short',day:'numeric'});
    const b = new Date(last.dayBase).toLocaleDateString(undefined,{weekday:'short',month:'short',day:'numeric'});
    return `${a} – ${b}`.toLowerCase();
  })();
  push('WEEK PLACEMENTS');
  push(rangeLabel);
  push(week.optimized ? 'source: optimizer week' : 'source: home week agenda');
  push('');
  for(const day of week.days){
    const label = typeof homeWeekDayLabel === 'function'
      ? homeWeekDayLabel(day,now)
      : new Date(day.dayBase).toLocaleDateString(undefined,{weekday:'short',month:'short',day:'numeric'});
    const full = new Date(day.dayBase).toLocaleDateString(undefined,{weekday:'long',month:'short',day:'numeric'});
    push(full.toUpperCase());
    if(label && label.toLowerCase() !== full.toLowerCase())push(`(${label})`);
    const rows = (day.homeDisplayedTimeline || day.timeline || [])
      .filter(row=>row && (row.kind === 'fill' || row.kind === 'scheduled' || row.kind === 'travel'));
    if(!rows.length){
      push('  — no placements');
      push('');
      continue;
    }
    for(const row of rows){
      const mins = Math.max(0,Math.round((row.end - row.start) / 60000));
      const name = row.kind === 'travel'
        ? `travel${row.toName ? ` to ${row.toName}` : ''}`
        : (row.h && row.h.name
          || (row.i != null && data[row.i] && data[row.i].name)
          || 'scheduled item');
      push(`  ${capacityTimeLabel(row.start)}–${capacityTimeLabel(row.end)}  ${name}  ${capacityMinutesLabel(mins)}  ${row.kind}`);
    }
    push('');
  }
  return lines.join('\n').trim() + '\n';
}

async function copyWeekPlacements(){
  const week = weekSnapshotForExport();
  if(!week){
    if(typeof showToast === 'function')showToast('no week agenda yet');
    return;
  }
  const text = formatWeekPlacementsText(week);
  const ok = await copyTextToClipboard(text);
  if(typeof showToast === 'function')showToast(ok ? 'week placements copied' : 'copy failed');
}

async function exportWeekPlacements(){
  const week = weekSnapshotForExport();
  if(!week){
    if(typeof showToast === 'function')showToast('no week agenda yet');
    return;
  }
  const text = formatWeekPlacementsText(week);
  const filename = weekPlacementsExportFilename(week);
  if(typeof downloadOrShareTextFile === 'function'){
    await downloadOrShareTextFile(filename,text,'text/plain','week placements exported');
    return;
  }
  const blob = new Blob([text],{type:'text/plain;charset=utf-8'});
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(()=>{ if(a.isConnected)document.body.removeChild(a); URL.revokeObjectURL(url); },1000);
  if(typeof showToast === 'function')showToast('week placements exported');
}

async function copyDayCapacityScorecard(){
  if(!_dayCapacityReport){
    if(typeof showToast === 'function')showToast('open an audit first');
    return;
  }
  const text = formatDayCapacityScorecardText(_dayCapacityReport,_dayCapacityTitle,_dayCapacitySub);
  const ok = await copyTextToClipboard(text);
  if(typeof showToast === 'function')showToast(ok ? 'day audit copied' : 'copy failed');
}

let _sharedDisplayAuditGen = 0;

function sharedDisplayAuditHtml(report){
  if(typeof shareConfigured === 'function' && !shareConfigured()) return '';
  const diagnosis = report && report.diagnosis ? report.diagnosis : 'checking the worker snapshot…';
  const text = typeof formatSharedDisplayAuditText === 'function'
    ? formatSharedDisplayAuditText(report || { diagnosis:'checking the worker snapshot…' })
    : diagnosis;
  return `
    <section class="capacity-section" id="shared-display-audit">
      <div class="capacity-section-head"><h3>shared display sync</h3><span>${escapeHtml((report && report.role) || 'checking')}</span></div>
      <p class="capacity-note">${escapeHtml(diagnosis)} Copy this day audit and paste it in chat. Ignore CSP .map warnings in the browser console; they are not the library pull.</p>
      <pre class="shared-display-audit-log">${escapeHtml(text)}</pre>
    </section>`;
}

function startSharedDisplayAudit(report){
  if(!report || typeof buildSharedDisplayAuditReport !== 'function') return;
  const gen = ++_sharedDisplayAuditGen;
  report.sharedDisplay = buildSharedDisplayAuditReport();
  void (async()=>{
    let live = null;
    try{
      live = typeof inspectSharedAgendaForAudit === 'function'
        ? await inspectSharedAgendaForAudit()
        : { skipped:'no_inspect' };
    }catch(error){
      live = {
        error:typeof tingsShareErrorSummary === 'function'
          ? tingsShareErrorSummary(error)
          : String(error && error.message || error)
      };
    }
    if(gen !== _sharedDisplayAuditGen || _dayCapacityReport !== report) return;
    report.sharedDisplay = buildSharedDisplayAuditReport(live);
    const node = $('shared-display-audit');
    if(!node) return;
    const wrap = document.createElement('div');
    wrap.innerHTML = sharedDisplayAuditHtml(report.sharedDisplay);
    const next = wrap.firstElementChild;
    if(next) node.replaceWith(next);
  })();
}

function renderDayCapacityScorecard(report){
  const content = $('day-capacity-content');
  if(!content || !report)return;
  const metric = (label,value,detail='',tone='')=>`
    <div class="capacity-metric${tone ? ` ${tone}` : ''}">
      <span>${escapeHtml(label)}</span><b>${escapeHtml(value)}</b>${detail ? `<small>${escapeHtml(detail)}</small>` : ''}
    </div>`;
  const coverage = capacityCoverageLabel(report);
  const budgetUse = `${Math.round((Number(report.budgetUtilization) || 0) * 100)}%`;
  const {auditHeadline,auditDetail} = capacityAuditSummary(report);
  const agendaRows = report.agendaRows.length
    ? report.agendaRows.map(row=>`
      <div class="capacity-agenda-row ${escapeHtml(row.kind)}">
        <time>${capacityTimeLabel(row.start)}<small>${capacityTimeLabel(row.end)}</small></time>
        <div><b>${escapeHtml(row.name)}</b><small>${capacityMinutesLabel(row.minutes)} / ${escapeHtml(row.kind)}</small></div>
      </div>`).join('')
    : '<p class="capacity-empty">The agenda builder committed no timed rows.</p>';
  const gapRows = report.placementGaps.length
    ? report.placementGaps.map(gap=>{
      const labels = {
        missed:'could place',
        'critical-miss':'critical miss',
        'weather-deferred':'weather deferred',
        'assigned-elsewhere':'placed elsewhere',
        'budget-capped':'budget capped',
        'no-fit':'no static fit'
      };
      return `
        <div class="capacity-gap ${escapeHtml(gap.status)}" data-capacity-gap-status="${escapeHtml(gap.status)}">
          <div class="capacity-gap-time">
            <b>${capacityTimeLabel(gap.start)}-${capacityTimeLabel(gap.end)}</b>
            <span>${capacityMinutesLabel(gap.minutes)}</span>
          </div>
          <div class="capacity-gap-result">
            <strong>${escapeHtml(labels[gap.status] || gap.status)}</strong>
            <small>${escapeHtml(gap.explanation)}</small>
          </div>
        </div>`;
    }).join('')
    : '<p class="capacity-empty">No open scheduler gaps remain.</p>';
  const blocks = report.blockedBreakdown.length
    ? report.blockedBreakdown.map(block=>`<span>${escapeHtml(block.label)} <b>${capacityMinutesLabel(block.minutes)}</b></span>`).join('')
    : '<span>none</span>';
  const unplaced = report.unplacedItems.length
    ? report.unplacedItems.map(item=>`
      <div class="capacity-unplaced-item" data-capacity-item-index="${item.i}">
        <div class="capacity-unplaced-head">
          <b>${escapeHtml(item.name)}</b>
          <span>${escapeHtml(PRIORITY_LABELS[item.priority] || `P${item.priority}`)} / ${escapeHtml(item.type)}</span>
        </div>
        <p>${capacityMinutesLabel(item.remainingMinutes)} unplaced${item.placedMinutes ? ` / ${capacityMinutesLabel(item.placedMinutes)} placed` : ''}</p>
        <small>${escapeHtml(item.reason)}${item.window ? ` / ${escapeHtml(item.window)}` : ''}</small>
      </div>`).join('')
    : '<p class="capacity-empty">Every eligible item was fully placed.</p>';
  const traceRows = (report.plannerTrace || []).length
    ? report.plannerTrace.map(item=>{
      const score = plannerTraceScoreSummary(item);
      return `
        <details class="capacity-trace-item ${escapeHtml(item.status)}" data-capacity-trace-item>
          <summary>
            <span><b>${escapeHtml(item.name)}</b><small>${escapeHtml(item.status)} / ${escapeHtml(item.engine)}</small></span>
            <time>${escapeHtml(item.selected)}</time>
          </summary>
          <div class="capacity-trace-body">
            <p>${escapeHtml(item.decision)}</p>
            ${item.earliestClockFit != null ? `<p class="capacity-trace-clock">earliest clock-only fit <b>${capacityTimeLabel(item.earliestClockFit)}</b></p>` : ''}
            <ul>${(item.inputs || []).map(input=>`<li>${escapeHtml(input)}</li>`).join('')}</ul>
            ${score ? `<code>${escapeHtml(score)}</code>` : ''}
          </div>
        </details>`;
    }).join('')
    : '<p class="capacity-empty">No planner decisions were present for this day.</p>';
  const daySolveRows = report.plannerDiagnostics && (report.plannerDiagnostics.daySolves || []).length
    ? report.plannerDiagnostics.daySolves.map(solve=>{
      const parts = [
        solve.selectionStatus ? `selection ${solve.selectionStatus}` : '',
        solve.routePolishStatus ? `route polish ${solve.routePolishStatus}${solve.routePolishApplied ? ' applied' : ''}` : '',
        Number.isFinite(Number(solve.optionCount)) ? `${solve.optionCount} options` : '',
        Number.isFinite(Number(solve.routeTermCount)) ? `${solve.routeTermCount} route terms` : '',
        solve.reason || ''
      ].filter(Boolean).join(' · ');
      return `<span>${escapeHtml(`${solve.dayKey || 'day'} ${solve.phase || 'solve'}`)} <b>${escapeHtml(solve.status || 'unknown')}</b><small>${Math.round(Number(solve.elapsedMs) || 0)}ms${parts ? ` · ${escapeHtml(parts)}` : ''}</small></span>`;
    }).join('')
    : '<span>per-day solve detail <b>not recorded</b></span>';
  const routeSequence = (report.routeLocationSequence || []).join(' → ') || 'none';
  const revisits = (report.routeRevisitedLocations || []).join(', ') || 'none';
  content.innerHTML = `
    ${report.plannerIsPreview
      ? '<p class="capacity-note capacity-preview-note"><b>Fast preview:</b> the optimizer is still running, so placements and totals may change.</p>'
      : ''}
    <div class="capacity-export-hint">
      <span>copy / download = entire week placements</span>
      <button type="button" class="capacity-day-audit-copy" data-capacity-copy-day>copy this day audit</button>
    </div>
    ${sharedDisplayAuditHtml(report.sharedDisplay)}
    <div class="capacity-metrics">
      ${metric('eligible work',capacityMinutesLabel(report.outstandingLoad),`${report.eligibleCount} candidate${report.eligibleCount === 1 ? '' : 's'}`,'load')}
      ${metric('work placed',capacityMinutesLabel(report.placedLoadMinutes),`${coverage} of eligible work`,'net')}
      ${metric(report.plannerIsPreview ? 'budget used · preview' : 'budget used',budgetUse,`${capacityMinutesLabel(report.agendaUsedMinutes)} of ${capacityMinutesLabel(report.agendaBudgetMinutes)}`)}
      ${metric('missed gaps',String(report.missedOpportunityCount),`${capacityMinutesLabel(report.largestGapMinutes)} largest open gap`,report.missedOpportunityCount ? 'warning' : '')}
    </div>
    <div class="capacity-balance ${report.missedOpportunityCount || report.unplacedItems.length>report.intentionalDeferralCount ? 'deficit' : 'surplus'}">
      <div><span>placement audit</span><b>${escapeHtml(auditHeadline)}</b></div>
      <strong>${escapeHtml(auditDetail)}</strong>
    </div>
    <div class="capacity-facts" aria-label="scheduler totals">
      <span>open scheduler time <b>${capacityMinutesLabel(report.schedulerOpenMinutes)}</b></span>
      <span>budget remaining <b>${capacityMinutesLabel(report.placementBudgetRemaining)}</b></span>
      <span>scheduled events <b>${capacityMinutesLabel(report.scheduledMinutes)}</b></span>
      <span>travel committed <b>${capacityMinutesLabel(report.travelMinutes)}</b></span>
    </div>
    <section class="capacity-section">
      <h3>solve &amp; route diagnostics</h3>
      <div class="capacity-breakdown">
        <span>visible snapshot <b>${escapeHtml(report.plannerSolveStatus || (report.plannerIsPreview ? 'fast preview' : 'fast'))}</b></span>
        <span>runtime <b>${escapeHtml(report.plannerRuntimeState || 'not recorded')}${report.plannerIsRunning ? ' · running' : ''}</b></span>
        <span>background refinement <b>${report.plannerWasRefined ? 'incorporated' : (report.plannerIsRunning && report.plannerRuntimeState === 'refining' ? 'in progress' : 'not incorporated')}</b></span>
        ${report.plannerDiagnostics ? `<span>Solve <b>${Math.round(Number(report.plannerDiagnostics.solveDurationMs) || 0)}ms</b></span>` : ''}
        ${daySolveRows}
        <span>route legs <b>${(report.routeLegs || []).length}</b></span>
        <span>location runs <b>${escapeHtml(routeSequence)}</b></span>
        <span>revisited locations <b>${escapeHtml(revisits)}</b></span>
      </div>
      ${report.plannerRuntimeDetail ? `<p class="capacity-note">${escapeHtml(report.plannerRuntimeDetail)}</p>` : ''}
    </section>
    <section class="capacity-section">
      <div class="capacity-section-head"><h3>home agenda output</h3><span>${report.agendaRows.length}</span></div>
      <div class="capacity-agenda">${agendaRows}</div>
      ${report.hiddenAgendaRowCount ? `<p class="capacity-note">${report.hiddenAgendaRowCount} scheduler placement${report.hiddenAgendaRowCount === 1 ? '' : 's'} not shown in this day section because of the current pin or filter view.</p>` : ''}
    </section>
    <section class="capacity-section">
      <div class="capacity-section-head"><h3>planner decision trace</h3><span>${(report.plannerTrace || []).length}</span></div>
      <p class="capacity-note">${report.plannerIsPreview ? 'This is the fast preview/fallback snapshot; the optimizer may replace it when ready. ' : ''}Built only when this audit opens. It shows the planner’s inputs, resolved constraints, scores, and outcomes—not a continuous GLPK branch log. “Earliest clock-only fit” intentionally excludes location, travel, ordering, budget, and whole-day competition.</p>
      <div class="capacity-trace">${traceRows}</div>
    </section>
    <section class="capacity-section">
      <div class="capacity-section-head"><h3>remaining gap audit</h3><span>${report.placementGaps.length}</span></div>
      <div class="capacity-gaps">${gapRows}</div>
    </section>
    <section class="capacity-section">
      <h3>capacity context</h3>
      <div class="capacity-breakdown">
        <span>clock <b>${capacityMinutesLabel(report.totalCapacity)}</b></span>
        <span>blocked <b>${capacityMinutesLabel(report.blockedMinutes)}</b></span>
        <span>net <b>${capacityMinutesLabel(report.netAvailable)}</b></span>
        ${blocks}
      </div>
    </section>
    <section class="capacity-section">
      <div class="capacity-section-head"><h3>unplaced items</h3><span>${report.unplacedItems.length}</span></div>
      <div class="capacity-unplaced">${unplaced}</div>
      ${report.excludedItems?.length ? `<details class="capacity-trace-item">
        <summary>Outside today’s workload (${report.excludedItems.length})</summary>
        ${report.excludedItems.map(item=>`<p>${escapeHtml(item.name)} · ${escapeHtml(item.reason)}</p>`).join('')}
      </details>` : ''}
    </section>`;
}

function openDayCapacityScorecard(dayBase,weekMode = false){
  if(typeof buildDayCapacityScorecard !== 'function')return;
  const now = Date.now();
  const report = buildDayCapacityScorecard(load(),sortSettings,dayBase,now,{
    weekMode,
    weekSnapshot:weekMode ? _homeRenderedWeek : null,
    plannerRuntime:typeof homePlannerRuntimeState === 'function'
      ? homePlannerRuntimeState(_homeRenderedWeek) : null
  });
  const title = $('day-capacity-title');
  const sub = $('day-capacity-sub');
  const sheet = $('day-capacity-sheet');
  const titleText = report.isToday
    ? 'today agenda audit'
    : new Date(report.dayBase).toLocaleDateString(undefined,{weekday:'long',month:'short',day:'numeric'}).toLowerCase();
  const subText = report.isToday
    ? `${report.usesRenderedSnapshot ? 'current home agenda' : 'remaining day'} from ${new Date(report.rangeStart).toLocaleTimeString(undefined,{hour:'numeric',minute:'2-digit'})}`
    : (report.usesRenderedSnapshot ? 'current home agenda, full-day audit' : 'full-day agenda placement audit');
  if(title)title.textContent = titleText;
  if(sub)sub.textContent = subText;
  if(sheet)sheet.dataset.dayKey = report.dayKey;
  const stateBtn = $('day-capacity-planner-state');
  if(stateBtn && typeof applyHomePlannerStatusIndicator === 'function'){
    const liveState = typeof homePlannerRuntimeState === 'function'
      ? homePlannerRuntimeState(_homeRenderedWeek) : null;
    applyHomePlannerStatusIndicator(stateBtn,liveState);
  }
  _dayCapacityReport = report;
  _dayCapacityTitle = titleText;
  _dayCapacitySub = subText;
  startSharedDisplayAudit(report);
  renderDayCapacityScorecard(report);
  openSheet('day-capacity-sheet');
}

function setupDayCapacityHeader(header,dayBase,weekMode){
  if(!header)return;
  header.classList.add('day-section-header');
  header.dataset.capacityDay = dateKey(dayBase);
  let taps = [];
  let pointerStart = null;
  header.addEventListener('pointerdown',event=>{
    pointerStart = {id:event.pointerId,x:event.clientX,y:event.clientY};
  });
  header.addEventListener('pointercancel',()=>{ pointerStart = null; });
  header.addEventListener('pointerup',event=>{
    if(!pointerStart || pointerStart.id !== event.pointerId)return;
    const moved = Math.hypot(event.clientX - pointerStart.x,event.clientY - pointerStart.y);
    pointerStart = null;
    if(moved > 10){ taps = []; return; }
    const now = performance.now();
    taps = taps.filter(ts=>now - ts < 1600);
    taps.push(now);
    if(taps.length < 3)return;
    taps = [];
    event.preventDefault();
    event.stopPropagation();
    openDayCapacityScorecard(dayBase,weekMode);
  });
}

let _droppedDayBaseline = null;
let _droppedDayBaselineDay = null;

// STICKY TONE: darken a section header a touch while it is pinned at the
// viewport top (`.section-header.stuck` in styles.css) so the stuck label
// reads as attached to the viewport, not the page. Scroll events don't
// bubble but they do capture, so one document-level capture listener covers
// window and pane scrolling alike; rAF keeps the rect reads cheap.

// One week row and one day row. A lit day is saved for the lit week.
// The chips underneath are those saved pairs.
function ordinalWeekdayEditor(rules=[],id=''){
  const selected=normalizeOrdinalWeekdays(rules);
  const armed=selected.length?selected[0].ordinal:null;
  const weeks=[1,2,3,4,5,-1].map(n=>`<button type="button" class="schedule-chip${armed===n?' on':''}" data-ordinal-pick="${n}" aria-pressed="${armed===n}">${n===-1?'Last':['','1st','2nd','3rd','4th','5th'][n]}</button>`).join('');
  const days=['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].map((day,d)=>{
    const on=armed!=null&&selected.some(r=>r.ordinal===armed&&r.weekday===d);
    return `<button type="button" class="schedule-chip${on?' on':''}" data-ordinal-day="${d}" aria-pressed="${on}">${day}</button>`;
  }).join('');
  const chosen=selected.map(r=>{
    const label=ordinalWeekdaySummary([r]);
    return `<button type="button" class="ordinal-rule" data-ordinal="${r.ordinal}" data-ordinal-weekday="${r.weekday}" aria-label="Remove ${escapeHtml(label)}">${escapeHtml(label)}</button>`;
  }).join('');
  return `<details class="ordinal-editor"${id?` id="${id}"`:''}><summary>week of the month <small data-ordinal-summary>${escapeHtml(ordinalWeekdaySummary(selected)||'any week')}</small></summary><div class="ordinal-weeks" role="group" aria-label="Week">${weeks}</div><div class="schedule-chip-row ordinal-days" role="group" aria-label="Day">${days}</div><div class="ordinal-chosen"${selected.length?'':' hidden'}>${chosen}</div></details>`;
}
function readOrdinalWeekdays(host){return normalizeOrdinalWeekdays([...(host?.querySelectorAll('.ordinal-chosen [data-ordinal]')||[])].map(el=>({ordinal:Number(el.dataset.ordinal),weekday:Number(el.dataset.ordinalWeekday)})));}
function showOrdinalWeekDays(editor,rules){
  const armed=editor.querySelector('[data-ordinal-pick][aria-pressed="true"]');
  const ordinal=armed?Number(armed.dataset.ordinalPick):null;
  editor.querySelectorAll('[data-ordinal-day]').forEach(el=>{
    const on=ordinal!=null&&rules.some(r=>r.ordinal===ordinal&&r.weekday===Number(el.dataset.ordinalDay));
    el.classList.toggle('on',on);el.classList.remove('pending');el.setAttribute('aria-pressed',String(on));
  });
}
function paintOrdinalWeekdays(editor,rules){
  rules=normalizeOrdinalWeekdays(rules);
  const chosen=editor.querySelector('.ordinal-chosen');
  chosen.replaceChildren(...rules.map(r=>{
    const label=ordinalWeekdaySummary([r]);
    const button=document.createElement('button');
    button.type='button';button.className='ordinal-rule';
    button.dataset.ordinal=String(r.ordinal);button.dataset.ordinalWeekday=String(r.weekday);
    button.setAttribute('aria-label',`Remove ${label}`);button.textContent=label;
    return button;
  }));
  chosen.hidden=!rules.length;
  editor.querySelector('[data-ordinal-summary]').textContent=ordinalWeekdaySummary(rules)||'any week';
  showOrdinalWeekDays(editor,rules);
  const busy=editor.closest('[data-blocked-row]');
  if(busy)saveBlockedTimePatch(Number(busy.dataset.blockedRow),{ordinalWeekdays:rules});
  else{editor.dispatchEvent(new Event('change',{bubbles:true}));if(editor.closest('#detail-sheet'))setDetailDirty(true);}
}
document.addEventListener('click',e=>{
  const editor=e.target.closest&&e.target.closest('.ordinal-editor');if(!editor)return;
  const pick=e.target.closest('[data-ordinal-pick]');
  const day=e.target.closest('[data-ordinal-day]');
  const rule=e.target.closest('.ordinal-rule');
  if(!pick&&!day&&!rule)return;
  if(rule){
    paintOrdinalWeekdays(editor,readOrdinalWeekdays(editor).filter(r=>!(r.ordinal===Number(rule.dataset.ordinal)&&r.weekday===Number(rule.dataset.ordinalWeekday))));
    return;
  }
  if(pick){
    const ordinal=Number(pick.dataset.ordinalPick);
    const pending=editor.querySelector('[data-ordinal-day].pending');
    const arm=!(pick.getAttribute('aria-pressed')==='true'&&!pending);
    editor.querySelectorAll('[data-ordinal-pick]').forEach(el=>{
      const on=arm&&Number(el.dataset.ordinalPick)===ordinal;
      el.classList.toggle('on',on);el.setAttribute('aria-pressed',String(on));
    });
    if(pending){
      const weekday=Number(pending.dataset.ordinalDay);
      const rules=readOrdinalWeekdays(editor);
      if(!rules.some(r=>r.ordinal===ordinal&&r.weekday===weekday))rules.push({ordinal,weekday});
      paintOrdinalWeekdays(editor,rules);
    }else showOrdinalWeekDays(editor,readOrdinalWeekdays(editor));
    return;
  }
  const armed=editor.querySelector('[data-ordinal-pick][aria-pressed="true"]');
  if(!armed){
    editor.querySelectorAll('[data-ordinal-day].pending').forEach(el=>el.classList.remove('pending'));
    day.classList.add('pending');
    return;
  }
  const ordinal=Number(armed.dataset.ordinalPick),weekday=Number(day.dataset.ordinalDay);
  const rules=readOrdinalWeekdays(editor);
  const exists=rules.some(r=>r.ordinal===ordinal&&r.weekday===weekday);
  paintOrdinalWeekdays(editor,exists?rules.filter(r=>!(r.ordinal===ordinal&&r.weekday===weekday)):rules.concat([{ordinal,weekday}]));
});
