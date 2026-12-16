import type {Metadata} from "next";
import Storefront from "@/components/storefront";

const title = "Research Peptides & Laboratory Supplies | PURE";
const description = "Compare research peptides and laboratory supplies by size, format and price. Browse the PURE catalog, read research guides and review supplier sample reports.";

export const metadata: Metadata = {
 title,
 description,
 openGraph: {title, description, siteName:"PURE", type:"website", url:"/"}
};

export default function Page(){
 return <Storefront/>;
}
