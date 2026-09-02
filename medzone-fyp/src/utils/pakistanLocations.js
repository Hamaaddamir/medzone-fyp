// Cascading Province → City lists for the checkout delivery address. "Other"
// is appended to every city list so an address outside these major cities can
// still be entered as free text rather than blocking checkout.

export const OTHER_CITY = 'Other';

export const CITIES_BY_PROVINCE = {
    Punjab: [
        'Lahore', 'Faisalabad', 'Rawalpindi', 'Gujranwala', 'Multan', 'Sialkot',
        'Sargodha', 'Bahawalpur', 'Sheikhupura', 'Jhang', 'Gujrat', 'Sahiwal',
    ],
    Sindh: [
        'Karachi', 'Hyderabad', 'Sukkur', 'Larkana', 'Mirpur Khas', 'Nawabshah',
        'Jacobabad', 'Khairpur', 'Dadu', 'Thatta', 'Badin', 'Tando Adam',
    ],
    KPK: [
        'Peshawar', 'Abbottabad', 'Mardan', 'Swat', 'Kohat', 'Dera Ismail Khan',
        'Bannu', 'Charsadda', 'Nowshera', 'Mansehra', 'Haripur', 'Tank',
    ],
    Balochistan: [
        'Quetta', 'Gwadar', 'Turbat', 'Khuzdar', 'Chaman', 'Loralai', 'Hub',
        'Zhob', 'Sibi', 'Nasirabad', 'Kalat', 'Mastung',
    ],
    AJK: [
        'Muzaffarabad', 'Mirpur', 'Kotli', 'Rawalakot', 'Bagh', 'Bhimber',
        'Pallandri', 'Haveli', 'Athmuqam', 'Sudhanoti', 'Hattian Bala', 'Charhoi',
    ],
    'Gilgit-Baltistan': [
        'Gilgit', 'Skardu', 'Hunza', 'Chilas', 'Ghanche', 'Ghizer', 'Diamer',
        'Astore', 'Nagar', 'Kharmang', 'Shigar',
    ],
    Islamabad: ['Islamabad'],
};

export const PROVINCES = Object.keys(CITIES_BY_PROVINCE);

// Every province's city list, with "Other" always last.
export const citiesFor = (province) => {
    const cities = CITIES_BY_PROVINCE[province] || [];
    return [...cities, OTHER_CITY];
};
