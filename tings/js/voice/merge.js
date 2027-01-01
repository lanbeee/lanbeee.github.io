// Put changes that were worked out on a copy of the data into the live data.
// Compare individual fields so concurrent edits to unrelated settings survive.
// Native JSON dictionaries may arrive in a different key order.
function stable(value){
  return JSON.stringify(value,(_,v)=>v && typeof v==='object' && !Array.isArray(v)
    ? Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])) : v);
}

export function mergeChanges(data,changes){
  const conflicts=[];
  for(const {item,old,fields,gone} of changes){
    const row=data.find(h=>h.hid===item.hid);
    // A new item that was taken back.
    if(gone){
      if(row)data.splice(data.indexOf(row),1);
      continue;
    }
    if(!old){
      if(!row)data.push({...item});
      continue;
    }
    if(!row || fields.some(k=>stable(row[k])!==stable(old[k]) && stable(row[k])!==stable(item[k]))){
      conflicts.push(item.name);
      continue;
    }
    for(const key of fields)row[key]=item[key];
  }
  return conflicts;
}

// Merge only changed reminder overrides. The snapshot also contains derived
// delivery history, which must stay out of the phone's editable preferences.
export function mergeReminders(prefs,deltas,data,conflicts){
  let changed=false;
  for(const {reminder} of deltas){
    if(!reminder)continue;
    const {owner,old,item,enabled,wasEnabled}=reminder;
    const row=data.find(h=>'item:'+h.hid===owner);
    if(!row)continue;
    const choice={...prefs.items[owner]};
    const keys=[...new Set([...Object.keys(old),...Object.keys(item)])]
      .filter(k=>stable(old[k])!==stable(item[k]));
    if(keys.some(k=>stable(choice[k])!==stable(old[k]) && stable(choice[k])!==stable(item[k]))){
      conflicts.push(row.name);
      continue;
    }
    for(const key of keys){
      if(Object.hasOwn(item,key))choice[key]=item[key];
      else delete choice[key];
    }
    prefs.items[owner]=choice;
    if(enabled && !wasEnabled)prefs.enabled=true;
    changed=true;
  }
  return changed;
}

export function mergeSettings(settings, deltas){
  if(!settings || !Array.isArray(deltas) || !deltas.length)return false;
  let changed=false;
  for(const delta of deltas){
    if(!delta || typeof delta!=='object')continue;
    if(Array.isArray(delta.topics) && delta.topics.length){
      const existing=new Set((settings.topics || []).map(t=>String(t).toLowerCase()));
      const next=(settings.topics || []).slice();
      for(const topic of delta.topics){
        if(!existing.has(String(topic).toLowerCase())){
          next.push(topic);
          existing.add(String(topic).toLowerCase());
          changed=true;
        }
      }
      settings.topics=typeof normalizeTopics==='function' ? normalizeTopics(next) : next;
    }
    if(Array.isArray(delta.weatherProfiles) && delta.weatherProfiles.length){
      const list=(settings.weatherProfiles || []).slice();
      for(const profile of delta.weatherProfiles){
        if(!profile || !profile.id)continue;
        const idx=list.findIndex(p=>p && p.id===profile.id);
        const previous=delta.previousProfiles?.find(row=>row.id===profile.id);
        if(idx<0 && !previous){
          list.push(profile);
          changed=true;
        }else if(idx>=0 && previous && stable(list[idx])===stable(previous)){
          list[idx]=profile;
          changed=true;
        }
      }
      settings.weatherProfiles=typeof normalizeWeatherProfiles==='function' ? normalizeWeatherProfiles(list) : list;
    }
  }
  return changed;
}
