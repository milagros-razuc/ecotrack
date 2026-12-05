#ifndef ECOTRACK_READING_BUFFER_H
#define ECOTRACK_READING_BUFFER_H

#include <stddef.h>
#include <stdint.h>

enum class ReadingTimeBasis : uint8_t {
  unixEpoch,
  monotonicMillis,
};

struct ReadingBufferEntry {
  uint32_t timeValue;
  float temperatura;
  float humedad;
  int luminosidad;
  ReadingTimeBasis timeBasis;
};

constexpr uint32_t kMaxBufferedReadingAgeMs = 24UL * 60UL * 60UL * 1000UL;

inline bool estimateUnixTimestamp(const ReadingBufferEntry& entry,
                                  uint32_t syncMillis,
                                  uint32_t syncEpoch,
                                  uint32_t& estimatedEpoch) {
  if (entry.timeBasis == ReadingTimeBasis::unixEpoch) {
    estimatedEpoch = entry.timeValue;
    return true;
  }

  const uint32_t elapsedMs = syncMillis - entry.timeValue;
  if (elapsedMs > kMaxBufferedReadingAgeMs) return false;
  const uint32_t elapsedSeconds = elapsedMs / 1000UL;
  if (elapsedSeconds > syncEpoch) return false;
  estimatedEpoch = syncEpoch - elapsedSeconds;
  return true;
}

inline bool isExpiredMonotonicReading(const ReadingBufferEntry& entry,
                                      uint32_t nowMillis) {
  return entry.timeBasis == ReadingTimeBasis::monotonicMillis &&
         nowMillis - entry.timeValue > kMaxBufferedReadingAgeMs;
}

template <size_t Capacity>
class ReadingBuffer {
 public:
  bool push(const ReadingBufferEntry& entry) {
    if (count_ == Capacity) {
      head_ = (head_ + 1) % Capacity;
      --count_;
    }

    entries_[tail_] = entry;
    tail_ = (tail_ + 1) % Capacity;
    ++count_;
    return true;
  }

  bool peek(ReadingBufferEntry& entry) const {
    if (count_ == 0) return false;
    entry = entries_[head_];
    return true;
  }

  bool discardFront() {
    if (count_ == 0) return false;
    head_ = (head_ + 1) % Capacity;
    --count_;
    return true;
  }

  size_t size() const { return count_; }
  bool empty() const { return count_ == 0; }
  bool full() const { return count_ == Capacity; }
  size_t head() const { return head_; }
  size_t tail() const { return tail_; }

 private:
  ReadingBufferEntry entries_[Capacity] = {};
  size_t head_ = 0;
  size_t tail_ = 0;
  size_t count_ = 0;
};

template <size_t Capacity, typename PublishCallback>
size_t flushReadingBuffer(ReadingBuffer<Capacity>& buffer,
                          size_t batchSize,
                          PublishCallback publish) {
  size_t published = 0;
  while (published < batchSize) {
    ReadingBufferEntry entry{};
    if (!buffer.peek(entry) || !publish(entry)) break;
    buffer.discardFront();
    ++published;
  }
  return published;
}

#endif
