#pragma once

// State belongs to one applied location update, never a query, cooldown or
// surrounding object. Compare the complete (ASCII) POI ID, not a hash/prefix.
// No I/O here so the same code can be tested independently of Android.
struct PoiReceipt {
    long long token = 0;
    char hex[255] = {};
    int level = 0;
    bool conflict = false;
    bool positive_written = false;

    bool begin(const char *line, long long applied, long now) {
        token = 0;
        level = 0;
        conflict = positive_written = false;
        if (!line || applied < 100000000000000000LL || applied > 999999999999999999LL ||
            applied % 100000000 == 0 || now < applied / 100000000 ||
            now - applied / 100000000 > 180) return false;
        long long stamp = 0;
        for (int i = 0; i < 18; ++i) {
            if (line[i] < '0' || line[i] > '9') return false;
            stamp = stamp * 10 + line[i] - '0';
        }
        if (stamp != applied || line[18] != '\t') return false;
        const char *id = line + 19;
        int n = 0;
        for (; id[n] != '\n'; ++n) {
            char c = id[n];
            if (n >= 254 || !((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f')))
                return false;
            hex[n] = c;
        }
        if (n == 0 || (n & 1) || id[n+1]) return false;
        hex[n] = 0;
        token = applied;
        return true;
    }

    bool matches(const char *id, long long active, long now) const {
        if (!token || active != token || now < token / 100000000 ||
            now - token / 100000000 > 180 || !id) return false;
        const char *digits = "0123456789abcdef";
        int i = 0;
        for (; *id; ++id) {
            unsigned char c = static_cast<unsigned char>(*id);
            if (c < 33 || c > 126 || hex[i++] != digits[c >> 4] ||
                hex[i++] != digits[c & 15]) return false;
        }
        return !hex[i];
    }

    // A conflicting observation invalidates the witness for the entire task.
    // Even then a real positive still takes the ordinary TSV upload route.
    enum Action { None, Publish, Revoke };
    Action observe(int observed) {
        if (conflict || observed < 1 || observed > 4 || observed == level) return None;
        if (level) {
            conflict = true;
            return Revoke;
        }
        level = observed;
        return Publish;
    }

    bool force_tsv(int observed) const {
        return !positive_written && (observed == 3 || observed == 4);
    }
};
