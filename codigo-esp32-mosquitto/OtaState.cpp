#include "OtaState.h"

#ifdef ARDUINO
#include <Preferences.h>
#endif

OtaState::OtaState(OtaStateStorage& storage) : storage_(storage) {}

bool OtaState::load() {
  OtaStateData loaded;
  if (!storage_.load(loaded)) return false;
  data_ = loaded;
  return true;
}

bool OtaState::markHandled(uint32_t version, OtaResult result) {
  if (version == 0 || result == OtaResult::None) return false;
  OtaStateData updated = data_;
  updated.lastResult = result;
  if (!storage_.save(OtaStateField::LastResult, updated)) return false;
  data_.lastResult = updated.lastResult;

  updated = data_;
  updated.lastHandledVersion = version;
  if (!storage_.save(OtaStateField::LastVersion, updated)) return false;
  data_.lastHandledVersion = updated.lastHandledVersion;
  return true;
}

bool OtaState::setPending(uint32_t version,
                          int clientId,
                          const std::string& firmware) {
  if (version == 0 || clientId <= 0 || firmware.empty() ||
      !data_.pendingFirmware.empty()) {
    return false;
  }

  OtaStateData updated = data_;
  updated.pendingVersion = version;
  if (!storage_.save(OtaStateField::PendingVersion, updated)) return false;
  data_.pendingVersion = updated.pendingVersion;

  updated = data_;
  updated.clientId = clientId;
  if (!storage_.save(OtaStateField::ClientId, updated)) return false;
  data_.clientId = updated.clientId;

  updated = data_;
  updated.pendingFirmware = firmware;
  if (!storage_.save(OtaStateField::PendingFirmware, updated)) return false;
  data_.pendingFirmware = updated.pendingFirmware;
  return true;
}

bool OtaState::clearPending() {
  OtaStateData updated = data_;
  updated.pendingFirmware.clear();
  if (!storage_.save(OtaStateField::PendingFirmware, updated)) return false;
  data_.pendingFirmware.clear();

  updated = data_;
  updated.pendingVersion = 0;
  if (!storage_.save(OtaStateField::PendingVersion, updated)) return false;
  data_.pendingVersion = 0;

  updated = data_;
  updated.clientId = 0;
  if (!storage_.save(OtaStateField::ClientId, updated)) return false;
  data_.clientId = 0;
  return true;
}

const OtaStateData& OtaState::data() const {
  return data_;
}

#ifdef ARDUINO
namespace {
bool parseOtaResult(const String& text, OtaResult& result) {
  if (text.isEmpty()) {
    result = OtaResult::None;
    return true;
  }
  if (text == "downloading") result = OtaResult::Downloading;
  else if (text == "applied") result = OtaResult::Applied;
  else if (text == "rejected") result = OtaResult::Rejected;
  else if (text == "failed") result = OtaResult::Failed;
  else return false;
  return true;
}
}  // namespace

bool PreferencesOtaStateStorage::load(OtaStateData& output) {
  Preferences preferences;
  if (!preferences.begin(kOtaStateNamespace, false)) return false;

  OtaStateData loaded;
  loaded.lastHandledVersion = preferences.getUInt("lastVersion", 0);
  const String lastResult = preferences.getString("lastResult", "");
  const String pendingFirmware = preferences.getString("pendingFirmware", "");
  loaded.pendingVersion = preferences.getUInt("pendingVersion", 0);
  loaded.clientId = preferences.getInt("clientId", 0);
  preferences.end();

  if (!parseOtaResult(lastResult, loaded.lastResult)) return false;
  loaded.pendingFirmware = pendingFirmware.c_str();
  output = loaded;
  return true;
}

bool PreferencesOtaStateStorage::save(OtaStateField field,
                                       const OtaStateData& data) {
  Preferences preferences;
  if (!preferences.begin(kOtaStateNamespace, false)) return false;
  bool saved = false;
  switch (field) {
    case OtaStateField::LastVersion:
      saved = preferences.putUInt(
          "lastVersion", data.lastHandledVersion) != 0;
      break;
    case OtaStateField::LastResult:
      saved = preferences.putString(
          "lastResult", otaResultToString(data.lastResult)) != 0;
      break;
    case OtaStateField::PendingVersion:
      saved = preferences.putUInt(
          "pendingVersion", data.pendingVersion) != 0;
      break;
    case OtaStateField::ClientId:
      saved = preferences.putInt(
          "clientId", data.clientId) != 0;
      break;
    case OtaStateField::PendingFirmware:
      saved = data.pendingFirmware.empty()
          ? preferences.remove("pendingFirmware")
          : preferences.putString(
                "pendingFirmware", data.pendingFirmware.c_str()) != 0;
      break;
  }
  preferences.end();
  return saved;
}
#endif
