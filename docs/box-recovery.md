# HelioPilot στο RK322x

Βρείτε τη διεύθυνση του box από τον πίνακα DHCP του router. Για απομακρυσμένη πρόσβαση ορίστε το δικό σας HTTPS origin στο `HELIOPILOT_PUBLIC_ORIGIN` του gateway.

Το `systemd` εκκινεί και επαναφέρει τις υπηρεσίες `heliopilot`, `heliopilot-gateway` και `heliopilot-tunnel`. Το XFCE ανοίγει αυτόματα το HelioPilot στο HDMI όταν απαντήσει ο τοπικός server. Οι μετρήσεις του ρελέ και της αντλίας επανέρχονται όταν είναι ξανά διαθέσιμες οι αντίστοιχες συσκευές και, για την αντλία, η υπηρεσία iLetComfort.

Οι εκδόσεις βρίσκονται στον κατάλογο `/opt/heliopilot/releases` και η ενεργή έκδοση είναι ο σύνδεσμος `/opt/heliopilot/current`. Στις ενημερώσεις διατηρούμε τις ρυθμίσεις και τα κλειδιά στο `/etc/heliopilot`, καθώς και το setup του `admin` στο `/var/lib/heliopilot-gateway`. Ελέγχουμε τη νέα έκδοση πριν αλλάξουμε τον σύνδεσμο και κρατάμε την προηγούμενη για επαναφορά.

Μετά την αποθήκευση του setup, το box κρατά έως 30 ημέρες πραγματικών ενδείξεων θερμοκρασίας, DHW και ρελέ στο `/var/lib/heliopilot-gateway/telemetry`. Οι καταγραφές δείχνουν και τα κενά επικοινωνίας. Η βαθμονόμηση της πρόβλεψης απαιτεί επιπλέον έγκυρα διαστήματα με κατανάλωση νερού, πραγματικό χρόνο λειτουργίας θέρμανσης και ηλιακή ακτινοβολία, όπως περιγράφεται στο [adaptive.md](adaptive.md).

```bash
systemctl is-active NetworkManager ssh.socket lightdm heliopilot heliopilot-gateway heliopilot-tunnel
ip -br -4 addr show end0
curl -fsS http://127.0.0.1:4173/api/controller/status
cat /opt/heliopilot/current/RELEASE
sudo journalctl -u heliopilot -u heliopilot-gateway -u heliopilot-tunnel --since yesterday
```
